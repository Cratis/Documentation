---
title: Cratis Platform glossary for event sourcing and CQRS
description: The Cratis Platform glossary defines event sourcing, CQRS, read models, consistency and frontend terms, with links to detailed product explanations.
---

Event sourcing comes with its own vocabulary, and the Cratis stack adds a few terms of its own. This page
gives short definitions and identifies product-specific meanings where the same word describes different
things. Where a term has a fuller explanation, the name links to it. The products keep their own, more
detailed glossaries: [Chronicle](/chronicle/concepts/glossary/), [Arc](/arc/glossary/), and
[Screenplay](/screenplay/glossary/).

## Event sourcing

These are the core ideas behind [Chronicle](/chronicle/). The [Concepts](/chronicle/concepts/) section
explains how they fit together.

| Term | Definition |
| --- | --- |
| [Event](/chronicle/concepts/event/) | A fact — something that happened, named in the past tense (`AccountOpened`). Immutable and single-purpose. By convention an event has no nullable properties (Chronicle's analyzers warn about them); an optional value usually means you need a second event. |
| [Event type](/chronicle/concepts/event-type/) | The schema and identity of an event — its shape and name. |
| [Event source](/chronicle/concepts/event-source/) | The thing an event happened *to*, identified by an id (an account, a book). |
| [Event source definition](/chronicle/event-sources/) | A declared kind of event source (an account) with its named event streams and the dimensions that guard appends to each. The typed way to say where events go. |
| **Event stream** | A named part of an event source's history, such as an account's monthly transactions. Identified by a stream type and a stream id. |
| [Event sequence](/chronicle/concepts/event-sequence/) | An ordered, append-only stream of events you can subscribe to. The **event log** is the primary one — your source of truth. |
| **Sequence number** | An event's position within a sequence. |
| [Event store](/chronicle/concepts/event-store/) | Chronicle's named logical container for related events and configuration, containing namespaces. It is not necessarily one storage database or one cluster. |
| **Event sourcing** | Storing state as the full history of events, deriving current state by replaying them. See [when to use it](/chronicle/concepts/when-to-use-event-sourcing/). |
| [Namespace](/chronicle/concepts/namespaces/) | A named isolation partition within a Chronicle event store, commonly one per tenant. It does not authorize the caller. Unrelated to a C# or Kubernetes namespace. |
| **Tenant** | A product-owned group and data scope, with membership and authorization owned by the product. A common storage mapping is one [Chronicle namespace](/chronicle/concepts/namespaces/) per tenant; tenant identity is not a global customer identity. |
| [Workspace](/concepts/organization-workspace-namespace/#workspace) | In the shared Identity contract, the product-facing name for a tenant, not another identifier. A **Screenplay workspace file** instead packages a model application and its release baseline for rendering; it is not a customer tenant. |
| [Organization](/concepts/organization-workspace-namespace/#organization) | In Studio, the team's scope for members, projects and billing. Cratis Direct also calls its tenant scope an organization; in contract terms that is a workspace. The **planned platform organization** is a separate cross-product policy scope that does not own product membership. Neither meaning implies a migration or rename of the other. |
| **Identity** | Who or what caused an event. |
| **Correlation** | Links events that belong to the same logical operation. |
| [Causation](/chronicle/concepts/correlation-identity-causation/) | The chain of steps that led to an event, such as the root process and the command that appended it. With Arc, the command's name and property values are recorded in the chain, permanently. |
| [Tags](/chronicle/concepts/tagging/) | Labels on events for filtering and correlation — see also [event metadata tags](/chronicle/concepts/event-metadata-tags/). |
| [Aggregate](/arc/backend/csharp/chronicle/aggregates/) | A consistency boundary that encapsulates behavior and produces events. |
| [Constraint](/chronicle/constraints/) | A rule, such as uniqueness, that Chronicle checks when an event is appended and rejects the append if it fails. |
| [Dynamic consistency boundary](/chronicle/dynamic-consistency-boundary/) | Enforcing a rule that depends on current state under concurrency, by checking the state the decision was based on when the events are appended. Chronicle supports DCB-style decision models and append conditions; each event belongs to one event source. See [keeping decisions correct](/concepts/keeping-decisions-correct/). |
| Concurrency scope | The condition on one append: a position in the event log and a filter (event types, event source, stream). The kernel rejects the append if a matching event was written after the position. See [concurrency](/chronicle/events/concurrency/). |
| Append condition | What Chronicle checks together with an append: one or more concurrency scopes. Also called a **guard** when it comes from a read. See [how guards are derived](/chronicle/dynamic-consistency-boundary/how-guards-are-derived/). |
| [Decision read](/chronicle/read-models/decision-reads/) | A read of a read model that notes the log position before it folds, so the state you decide on becomes an append condition. |
| [Read protection](/chronicle/read-models/read-protection/) | Refusing reads that cannot guard a decision. In Chronicle it is the API that enforces this inside one unit of work. In Arc's .NET backend it is a mode, `Off`, `Measure` or `On`, that turns the API on for your commands. See [keeping decisions correct](/concepts/keeping-decisions-correct/). |
| **Protected read** | A read under read protection `On` that is read fresh and guarded, such as a read-model parameter on a command. |
| **Advisory read** | A read that is allowed but guards nothing, because a stale value is acceptable. In Arc's .NET backend it is marked `[Unprotected("why")]`. |
| **Measure** | The .NET Arc read protection mode between `Off` and `On`. Nothing changes for callers, and Arc records what `On` would do, so you can fix refused reads before turning it on. |
| [Per-stream read model](/chronicle/read-models/per-stream/) | A read model that folds one stream of an event source, such as one account's withdrawals in one month. The .NET declaration uses `[EventStream<TSource>(stream)]`. |
| [Stream decision](/arc/backend/csharp/chronicle/commands/stream-decisions/) | In Arc's .NET backend, a command reads the raw events of one stream through `IStreamReads` and returns `StreamDecision.Append(...)`, which guards that stream at the tail it read. |
| [Subject](/chronicle/concepts/subject/) | The person or entity whose personal data an event contains. PII is encrypted under a key per subject, which defaults to the event source id. |
| [PII](/chronicle/compliance/pii/) | Personal data marked for encryption at append time so it can be erased by deleting the subject's key. Marking syntax varies by client; .NET uses `[PII]`. See [event sourcing and GDPR](/concepts/event-sourcing-gdpr/). |

## Product and deployment scopes

These terms describe different products and deployment choices, not a universal hierarchy.

| Term | Definition |
| --- | --- |
| Project ([Studio](/studio/)) | The team's top-level unit of work within a Studio organization, grouping applications. It is not necessarily one .NET project file (`.csproj`). |
| Application ([Studio](/studio/)) | One system being built inside a project. Its model/render identity need not equal an output directory, project filename, root namespace or Chronicle event-store name. |
| [Environment (CLI)](/cli/environments/) | A deployment or runtime configuration selection, such as Development or Production. An environment is not a customer's identity and does not automatically select a Chronicle namespace. |
| [Cluster (Chronicle)](/chronicle/hosting/configuration/clustering/) | An Orleans deployment of cooperating Chronicle server nodes. A hosting boundary, not a customer membership boundary. |
| [Context (CLI)](/cli/context/) | A locally saved Chronicle connection profile with a server and defaults such as event store and namespace. It does not grant tenant membership, select a deployment environment or choose an Arc HTTP endpoint. |

## Turning events into state

How events become the things you read and the actions you take.

| Term | Definition |
| --- | --- |
| [Observer](/chronicle/concepts/observers/) | Anything that watches events and acts — a projection, reducer, or reactor. |
| [Projection](/chronicle/projections/) | Builds a read model by mapping events declaratively. |
| [Reducer](/chronicle/reducers/) | Builds a read model by folding events imperatively. |
| [Reactor](/chronicle/reactors/) | Produces side effects (notifications, calls to other systems) in response to events. An event can be delivered to a reactor more than once, so side effects should be safe to repeat. |
| [Replay](/chronicle/reactors/replay/) | Running an observer over events it has already processed, for example to rebuild a read model. Replay can re-deliver events to reactors. Where supported, a once-only handler skips replay; .NET marks it with `[OnceOnly]`. |
| [Read model](/chronicle/read-models/) | A queryable view shaped for one screen or question, built from events. |
| **Changeset** | The set of changes an observer applies for a single event. |
| [Eventual consistency](/chronicle/concepts/consistency/) | A read model that catches up shortly after an event is appended — the default. |
| [Immediate consistency](/chronicle/concepts/consistency/) | Read-after-write for a specific read: a passive model keyed by its event source id replays that source's events on demand, or the caller waits for the append's observers before reading a materialized model. Materialized projections update asynchronously, not inside the append. Fresh reads alone do not protect write-side decisions; use constraints or decision reads. |

## Full-stack: CQRS and the frontend

The terms [Arc](/arc/) and [Components](/components/) add on top of Chronicle.

| Term | Definition |
| --- | --- |
| [Command](/concepts/cqrs/) | An intent to change state. Arc's command declarations and handler APIs vary by backend. With Chronicle integration, a handler can return events for Arc to append; it can also return a response or nothing where supported. |
| [Query](/concepts/cqrs/) | A read of data, exposed to the frontend as a typed proxy. |
| **Observable query** | A query that holds a live connection and pushes new results when the data changes. |
| [CQRS](/concepts/cqrs/) | Command Query Responsibility Segregation — separating the write side (commands) from the read side (queries). See it in [C#](/cqrs/dotnet/), [TypeScript](/cqrs/typescript/), [Kotlin and Java](/cqrs/kotlin/), and [Elixir](/cqrs/elixir/). |
| [Proxy generation](/arc/understanding-the-proxy-boundary/) | Arc emitting a typed TypeScript client from backend commands and queries. Configure generation for your chosen backend. |
| [Concept](/fundamentals/csharp/concepts/) | A strongly-typed wrapper around a primitive (`AccountId` over `Guid`) so the compiler catches mix-ups. |
| [Agentic development](/agentic-development/) | Letting AI coding agents design, change and operate a system whose state is an event log and whose behavior is checked by executable specifications. |
| [Vertical slice](/arc/vertical-slices/) | Everything for one behavior — command, events, projection, UI, specs — kept together in one folder. |
| [Event modeling](/event-modeling/) | Designing a system as one timeline of screens, commands, events and read models before writing code. |
| [Spec-driven development](/spec-driven-development/) | Writing the event model and its Given/When/Then specifications first, then checking code, written by people or agents, against them. |

New to all this? Start with [Why developers choose Cratis](/why-cratis/), then the [Chronicle tutorial](/chronicle/tutorial/).
