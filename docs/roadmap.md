# Portable procedures • research roadmap

This page records the original research plan. The
[planning draft audit](baseline.md) describes the starting point.
For the resulting workflow grammars, execution protocols and conformance
suites, use the [current index](README.md).

A procedure should be understandable to a business owner and precise enough for two independent implementations to make the same decisions. The first milestone is a validated procedure with typed connections and generated diagrams. It should work with synthetic data, offline, before any provider integration.

## Work and dependencies

Each issue owns a decision, a worked example, a counterexample and reproducible evidence. Follow the links for acceptance criteria. The prerequisites are also GitHub blocking relationships.

| Issue | Depends on | Evidence |
| --- | --- | --- |
| [1. Audit the draft and preserve a reproducible migration baseline](https://github.com/TechSpokes/sops/issues/1) | None | [Migration audit](baseline.md) and draft checks |
| [2. Define resource identity, schema resolution and locked imports](https://github.com/TechSpokes/sops/issues/2) | 1 | [Locked offline schema bundle](resources.md) |
| [3. Specify provided ports, required capabilities and composition](https://github.com/TechSpokes/sops/issues/3) | 2 | [One port with fixture and remote bindings](ports.md) |
| [4. Specify typed collections, repeated invocations and deterministic joins](https://github.com/TechSpokes/sops/issues/4) | 1, 3 | [Collection scenarios](collections.md) and joins |
| [5. Validate data bindings and control-flow dependencies](https://github.com/TechSpokes/sops/issues/5) | 3, 4 | [Data bindings and path availability](bindings.md) |
| [6. Specify durable transitions, effect delivery and recovery](https://github.com/TechSpokes/sops/issues/6) | 4 | [Crash and restart traces](recovery.md) |
| [7. Map external contracts and workflows without silent semantic loss](https://github.com/TechSpokes/sops/issues/7) | 2, 3, 4 | [Import fidelity matrix](imports.md) |
| [8. Generate business, data and capability views from one graph](https://github.com/TechSpokes/sops/issues/8) | 5 | [Projection](diagrams.md), [coffee shop](coffee-views.md), [review](review-views.md) |
| [9. Prove portable execution with independent Rust and TypeScript runners](https://github.com/TechSpokes/sops/issues/9) | 5, 6 | [Transition vectors and parity results](../conformance/README.md) |

## Design boundaries

1. **Authoring.** Parse YAML and JSON into one JSON-compatible data model. Specify duplicate-key handling, scalar precision and string versions. Use [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) as the data contract. Generate editor support and language types from it. Avoid round trips through a language-specific type system.
2. **Identity.** Separate canonical resource URI, qualified name, version, retrieval location and implementation. Prefer an absolute HTTPS ID and allow local offline resolution. A reverse-DNS name such as `org.example.orders` is a useful alias. A URN must follow [RFC 8141](https://www.rfc-editor.org/rfc/rfc8141) and the namespace's rules. Preserve imported dialects, nested IDs and fragment bases. Lock the dependency closure, including source identity and integrity. Pin a running execution to its resolved revision.
3. **Contracts.** A procedure can implement a provided port and consume named required ports. An application binds the latter to adapters before dispatch. Model request/reply, jobs, events and streams separately where semantics differ. Include outcome, authority, cancellation and idempotency guarantees. A business operation can use a model, a deterministic function, a human or another procedure. Keep credentials and endpoints in trusted deployment configuration.
4. **Compilation.** Validate shape, resolve references, check required capabilities, then analyze control flow and data availability. Mark uncertain compatibility for runtime checks. Generate actor, control, data and capability views from the resolved plan. Distinguish potential paths from an actual execution trace. Reject unsupported mandatory extensions. Optional presentation annotations can be ignored.
5. **Execution.** Given a pinned plan, prior state and recorded event, compute the next state and requested effects. Supply time, identifiers and external decisions as recorded inputs. Define ordering, numeric limits, null versus missing and cancellation races across implementations. Replay consumes recorded observations. Regenerating model output is a new effect.
6. **Recovery.** Commit a transition and pending effects atomically with a concurrency guard. Perform external calls outside that transaction. Distinguish never started, confirmed failure, success and uncertain outcome. Reconcile uncertain writes before repeating them. Separate business records, execution history, immutable artifacts and secrets. Stage a replacement, verify the approved revision and retain the prior published version until commit.

## Import and discovery experiments

| External description | Probe | Preserve or report |
| --- | --- | --- |
| [JSON Schema](https://json-schema.org/understanding-json-schema/structuring) | Anonymous sibling schemas, recursive references, bundling | Resolution base, dialect, source pointer and validation behavior |
| [OpenAPI](https://spec.openapis.org/oas/latest.html) | Multiple success bodies for an HTTP operation | Media type, status, parameters, security and error mapping |
| [MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) | Tool without an output schema | Unknown output and effect guarantees remain unresolved |
| [AsyncAPI](https://www.asyncapi.com/docs/reference/specification/latest) and [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) | Correlated reply delivered twice | Separate business correlation from event source and ID |
| [Arazzo](https://spec.openapis.org/arazzo/latest.html) and [Open Workflow](https://github.com/open-workflow-specification/specification/blob/main/dsl.md) | Decision, iteration and unsupported expression | Preserve control semantics or require a compatible adapter |

Classify imports as exact, mapped, adapter required or unsupported. Retain the source revision, original pointer and transformations. Discovery through an [API catalog](https://www.rfc-editor.org/rfc/rfc9727) confers no authority to retrieve or invoke a service. Test with local descriptions first.

## Reference procedures

Use the coffee shop for delegation, a fictional invoice for typed validation and uncertain writes, transcript chunks for parallel correlation, and a fictional checklist for nested evidence and revision-specific approvals. Publish synthetic inputs only. Keep the specification and conformance vectors portable even when tooling uses a particular language.
