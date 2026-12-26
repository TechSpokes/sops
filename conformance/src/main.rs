use serde_json::{json, Value};
use std::io;

fn transition(case: &Value) -> Value {
    assert_eq!(case["prior"]["step"], "decide");
    match case["event"]["approved"].as_bool() {
        Some(approved) => {
            let key = if approved { "yes" } else { "no" };
            let next = case["plan"][key].as_str().unwrap();
            json!({"state":{"step":next}, "effects":[], "errors":[]})
        }
        None => json!({"state":case["prior"], "effects":[], "errors":["EXPECTED_BOOLEAN"]}),
    }
}

fn main() {
    let suite: Value = serde_json::from_reader(io::stdin()).unwrap();
    assert_eq!(suite["version"], "1.0.0");
    let cases = suite["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        assert_eq!(transition(case), case["expected"], "{}", case["id"]);
    }
    let negative = &suite["negative"];
    let approved = cases.iter().find(|c| c["id"] == "approved").unwrap();
    assert_eq!(transition(negative), approved["expected"]);
    assert_ne!(transition(negative), negative["expected"]);
    println!("Rust passed {} cases and detected divergence", cases.len());
}
