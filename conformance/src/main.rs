use serde_json::{json, Value};
use std::io;

const MAX: u64 = 9_007_199_254_740_991;

fn nonempty(v: &Value) -> bool {
    v.as_str().is_some_and(|s| !s.is_empty())
}

fn write(s: &mut Value, e: &Value, effects: &mut Vec<Value>) -> Result<(), &'static str> {
    if e["execution"] != s["execution"] || e["effect"] != s["effect"] {
        return Err("WRONG_EFFECT");
    }
    let phase = s["phase"].as_str().unwrap().to_owned();
    let attempt = s["attempt"].as_u64().unwrap();
    let cancel = s["cancelRequested"] == true;
    let next = match e["kind"].as_str().unwrap() {
        "cancel" if cancel || phase == "completed" => return Ok(()),
        "cancel" => {
            s["cancelRequested"] = json!(true);
            if phase == "pending" {
                "cancelled"
            } else {
                "uncertain"
            }
        }
        "claim" if phase != "pending" => return Err("NOT_PENDING"),
        "claim" => {
            let ids = s["deliveries"].as_array_mut().unwrap();
            if !nonempty(&e["delivery"]) || ids.contains(&e["delivery"]) {
                return Err("INVALID_DELIVERY");
            }
            ids.push(e["delivery"].clone());
            s["attempt"] = json!(attempt + 1);
            effects.push(json!({"execution":s["execution"],"effect":s["effect"],
                "attempt":attempt+1,"delivery":e["delivery"]}));
            "claimed"
        }
        _ if attempt == 0
            || e["attempt"] != attempt
            || s["deliveries"].as_array().unwrap().last() != Some(&e["delivery"]) =>
        {
            return Err("STALE_OBSERVATION")
        }
        "unknown" if phase == "claimed" => "uncertain",
        "unknown" if phase == "uncertain" => return Ok(()),
        "confirmed" if phase == "completed" && s["receipt"] == e["receipt"] => return Ok(()),
        "confirmed" if phase == "claimed" || phase == "uncertain" => {
            if !nonempty(&e["receipt"]) {
                return Err("INVALID_RECEIPT");
            }
            s["receipt"] = e["receipt"].clone();
            "completed"
        }
        "fencedNotStarted" if phase == "uncertain" => {
            if cancel {
                "cancelled"
            } else {
                "pending"
            }
        }
        _ => return Err("INVALID_TRANSITION"),
    };
    let version = s["version"].as_u64().unwrap();
    if version >= MAX {
        return Err("VERSION_LIMIT");
    }
    s["version"] = json!(version + 1);
    s["phase"] = json!(next);
    Ok(())
}

fn integer(s: &str) -> Option<i64> {
    let n = s.parse::<i64>().ok()?;
    (n.unsigned_abs() <= MAX && n.to_string() == s).then_some(n)
}

// Fixed-width UTC allows lexical ordering only after calendar validation.
fn timestamp(s: &str) -> bool {
    let pattern = b"0000-00-00T00:00:00.000Z";
    if s.len() != pattern.len()
        || !s.bytes().zip(pattern).all(|(c, &p)| {
            if p == b'0' {
                c.is_ascii_digit()
            } else {
                c == p
            }
        })
    {
        return false;
    }
    let number = |a, b| s[a..b].parse::<usize>().unwrap();
    let (year, month, day) = (number(0, 4), number(5, 7), number(8, 10));
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = [
        0,
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    year > 0
        && month <= 12
        && day > 0
        && day <= days[month]
        && number(11, 13) < 24
        && number(14, 16) < 60
        && number(17, 19) < 60
}

fn apply(
    plan: &Value,
    s: &mut Value,
    e: &Value,
    effects: &mut Vec<Value>,
) -> Result<(), &'static str> {
    match plan.get("kind").and_then(Value::as_str) {
        None => {
            assert_eq!(s["step"], "decide");
            let approved = e["approved"].as_bool().ok_or("EXPECTED_BOOLEAN")?;
            *s = json!({"step": plan[if approved {"yes"} else {"no"}]});
        }
        Some("write") => return write(s, e, effects),
        Some("join") => {
            let slots = s["slots"].as_array_mut().unwrap();
            let index = e["index"]
                .as_u64()
                .and_then(|i| usize::try_from(i).ok())
                .ok_or("INVALID_INDEX")?;
            let slot = slots.get_mut(index).ok_or("INVALID_INDEX")?;
            if !e["value"].is_string() {
                return Err("INVALID_VALUE");
            }
            if !slot.is_null() {
                return if *slot == e["value"] {
                    Ok(())
                } else {
                    Err("CONFLICT")
                };
            }
            *slot = e["value"].clone();
            if !slots.iter().any(Value::is_null) {
                effects.push(json!({"joined":slots}))
            }
        }
        Some(kind @ ("integer" | "time")) => {
            let v = e
                .get("value")
                .ok_or("MISSING_VALUE")?
                .as_str()
                .ok_or("INVALID_VALUE")?;
            let t = plan["threshold"].as_str().ok_or("INVALID_VALUE")?;
            let reached = if kind == "integer" {
                integer(v).ok_or("INVALID_VALUE")? >= integer(t).ok_or("INVALID_VALUE")?
            } else {
                if !timestamp(v) || !timestamp(t) {
                    return Err("INVALID_VALUE");
                }
                v >= t
            };
            *s = json!({"reached":reached});
        }
        _ => panic!("unsupported plan"),
    }
    Ok(())
}

fn transition(case: &Value) -> Value {
    let mut state = case["prior"].clone();
    let mut effects = vec![];
    match apply(&case["plan"], &mut state, &case["event"], &mut effects) {
        Ok(()) => json!({"state":state,"effects":effects,"errors":[]}),
        Err(code) => json!({"state":case["prior"],"effects":[],"errors":[code]}),
    }
}

fn main() {
    let batch: Value = serde_json::from_reader(io::BufReader::new(io::stdin().lock())).unwrap();
    assert_eq!(batch["version"], "1.0.0");
    let results: Vec<_> = batch["cases"]
        .as_array()
        .unwrap()
        .iter()
        .map(transition)
        .collect();
    println!("{}", serde_json::to_string(&results).unwrap());
}
