---
title: How availability and rehearsals work together
description: Follow a Cratis request through suspension, availability gates, rehearsal selection, configuration and data, and see what each mechanism decides on its own.
---

Cratis runs one deployment: production. Two mechanisms let you change what a caller sees of it without deploying anything else. **Availability** decides whether a part of the application exists for a caller. A **rehearsal** gives an authorized caller a stage inside production, with its own configuration, its own data and its own availability preset.

They are separate features that share a vocabulary. This page explains each on its own, then shows how a single request meets both. The code examples use Arc's .NET backend; follow the links for the details of each API.

## The story in one picture

A request meets the mechanisms in a fixed order. A request that fails an earlier step never reaches a later one.

```mermaid
flowchart TD
    Request["Request<br/>(command or query)"] --> Auth["Authenticate<br/>AuthProxy or the host"]
    Auth --> Select{"Asks for a rehearsal?<br/>x-cratis-rehearsal"}
    Select -- "no" --> Prod["Run in production"]
    Select -- "yes" --> Gates{"Allowed to select it?<br/>switching on, available,<br/>authorized"}
    Gates -- "no" --> Refuse403["403 Forbidden<br/>with the refusal reason"]
    Gates -- "yes" --> Reh["Run in the rehearsal"]
    Prod --> Susp
    Reh --> Susp{"Suspended?"}
    Susp -- "yes" --> Suspended["403 Suspended"]
    Susp -- "no" --> Avail{"Availability gates<br/>for the part"}
    Avail -- "closed or unknown" --> NotAvail["403 NotAvailable"]
    Avail -- "decision failed" --> Retry["503 retryable"]
    Avail -- "open" --> Authz["Authorize and validate"]
    Authz --> Handler["Handler runs"]
```

## Availability: is this part there for you?

Authorization says who may do something. Availability says whether a part of the application exists for a caller at all: a commercial package, a preview, a capability switched off during an incident.

You declare availability on the part itself, with types rather than rules:

```csharp
[Command]
[AvailableFor<Plus, Preview>]
public record ResetScore(VesselId Vessel)
{
    public ScoreReset Handle() => new(Vessel);
}
```

`Plus` and `Preview` are **audiences**: named groups that the model declares. Who belongs to an audience is runtime data and changes without a redeploy. Your `IAudienceSource` supplies it, and an audience can be granted to a tenant, a user or the system caller.

```mermaid
flowchart LR
    subgraph Grants["Grants, from your IAudienceSource"]
        T["Tenant grants"]
        U["User grants"]
        S["System grants"]
    end
    T --> Union["Effective audiences<br/>(union, no precedence)"]
    U --> Union
    S --> Union
    Union --> Gate{"Gate on the part<br/>AvailableFor, Available, AvailableWhen"}
    Susp["Suspensions<br/>checked first, deny wins"] --> Gate
    Gate -- "open" --> Continue["Continue to authorization"]
    Gate -- "closed or unknown" --> Deny["NotAvailable"]
```

Four rules hold everywhere:

- **Unknown denies.** An audience that was not resolved, or a value that is absent, never opens a gate.
- **An outage is not a denial.** A store that is down or a provider that throws gives the caller a retryable `503`, never a "not available".
- **Suspension wins.** An operator can suspend any module, feature, slice or part for a tenant, a user or the system, with nothing declared in the model. A suspension is checked before the gates and beats every grant.
- **Availability has its own reason.** A refused request reports `NotAvailable` or `Suspended` with status `403`, and a client tells either apart from an authorization denial.

Clients learn what is closed from the `/.cratis/availability` observable query. It emits the current list first and again each time it changes, so open sessions update without a reload. Parts that are closed to the caller are also left out of the MCP tool listing.

Start with [availability gates](/arc/backend/csharp/availability/), then the [availability engine](/arc/backend/csharp/availability-engine/) and [suspending parts](/arc/backend/csharp/availability-engine/suspending-parts/).

## Rehearsals: a stage inside production

Some work needs a place to try things out: an integration against a partner's test system, data that must not mix with real data, a set of parts switched on for a preview. A rehearsal is that place, declared by the application and selected per request. Every request runs in production unless it asks for a rehearsal.

A rehearsal has three facets:

| Facet | What it changes |
| --- | --- |
| Configuration | Values set for the rehearsal. Anything it does not set falls back to production. |
| Availability | A preset of granted audiences and suspended parts, on top of production. |
| Data | A separate event store. Read models start from production's and overlay it. |

You declare a rehearsal once, when you add Arc:

```csharp
builder.AddCratisArc(configureBuilder: arc => arc
    .WithAvailability()
    .WithRehearsal("Staging", r => r
        .AvailableFor<Rehearsers>()
        .Authorize("RehearsalUsers")
        .Grants("Preview")
        .Suspends("Payments/Settlement")));
```

### Selecting one

Switching is off by default, so production is unaffected unless the application opens it. A caller selects a rehearsal with the `x-cratis-rehearsal` header. The selection succeeds only when all of these hold:

1. The application allows rehearsal switching (`AllowRehearsalSwitching`).
2. Behind AuthProxy, the operator lock `Rehearsals:Selection:Enabled` is open.
3. The rehearsal is available to the caller. Their real audiences decide this, so a rehearsal can never make itself available.
4. The caller satisfies the rehearsal's authorization policy.

```mermaid
sequenceDiagram
    participant C as Caller
    participant P as AuthProxy
    participant A as Arc
    C->>P: Request with x-cratis-rehearsal: Staging
    P->>A: Confirm the selection (purpose=select)
    A-->>P: Selectable, or a refusal
    alt selectable
        P->>A: Forward the request with a rehearsal the identity proof covers
        A->>A: Run in Staging
        A-->>C: Result
    else refused
        P-->>C: 403 with the refusal, never a silent fallback to production
    end
```

When AuthProxy forwards a verified identity proof (`Cratis:Arc:ForwardedIdentity`), Arc accepts only the rehearsal it covers, and AuthProxy writes the header itself after Arc confirms the selection. Without one, selection rests on `AllowRehearsalSwitching` and the rehearsal's gates. A Development host reached directly accepts the header as sent, so tooling such as Lens can select a rehearsal. A caller can never select a branch: Arc ignores the `x-cratis-branch` header.

A request that asks for a rehearsal it may not use is refused with `403 Forbidden` and a reason such as `not-available`, `forbidden`, `switching-not-allowed`, `undeclared` or `not-proven`. It is never run in production instead.

### What changes inside

```mermaid
flowchart LR
    Req["Request in Staging"] --> Cfg["Configuration<br/>rehearsals:Staging:* falls back to production"]
    Req --> Pre["Availability<br/>Grants and Suspends on top of production"]
    Req --> Dat["Data<br/>events go to the rehearsal's event store"]
    Dat --> Reactors["Reactors run in the rehearsal<br/>with the rehearsal's configuration"]
    Dat --> RM["Read models overlay production's<br/>removed rows are hidden"]
    Dat -. "only if AllowMerge" .-> Merge["Merge into production<br/>deletes the rehearsal"]
```

- **Configuration.** Settings live beside production's, under `rehearsals:<Name>:<key>`. Staging can use a partner's sandbox URL while it keeps production's timeout. Read them through `IRehearsalOptions<T>`, or register a client once per rehearsal with `AddPerRehearsal`.
- **Availability.** `Grants` are audiences every caller holds while inside the rehearsal. `Suspends` names paths that are suspended there, and a suspension can never be overridden. A rehearsal can also let callers override availability: `Narrow` switches parts off only, `Widen` switches them on and off. Production drops any override it receives.
- **Data.** With Chronicle, what the request appends lands in an event store of its own, addressed as a namespace next to the tenant's: the rehearsal `Staging` of tenant `acme` is `acme~staging`. Chronicle stamps the rehearsal on each event's context, so a reactor knows where an event came from. Merging a rehearsal into production is off unless the declaration opts in. How the kernel stores, overlays, replays and merges a rehearsal is covered in [Chronicle rehearsals and branches](/chronicle/rehearsals/).

Every selection, refusal and use of overrides is audited. Without Chronicle the record is a structured log entry and a span event; with Chronicle it is also an event in the tenant's production event log, so the trail survives when a rehearsal is merged or reset.

Start with [rehearsals](/arc/backend/csharp/rehearsals/), then [declaring](/arc/backend/csharp/rehearsals/declaring/), [selecting](/arc/backend/csharp/rehearsals/selecting/), [configuration](/arc/backend/csharp/rehearsals/configuration/), [data](/arc/backend/csharp/rehearsals/data/) and [auditing](/arc/backend/csharp/rehearsals/auditing/). Chronicle clients document their side in each client's rehearsals and branches pages.

## Where the two meet

| | Availability | Rehearsal |
| --- | --- | --- |
| Question it answers | Does this part exist for this caller? | Which stage does this request run in? |
| Scope | A command, a read model, or a module, feature or slice | A whole request, including its configuration and data |
| Decided by | Audiences, conditions and suspensions | Switching settings, the rehearsal's gates and policy |
| Default | Everything is available when no gate is declared | Production, always |
| Changes data | No | Yes, a separate event store |

They meet in three places:

1. **Gating the stage.** A rehearsal is itself gated with the same availability vocabulary as a command: `AvailableFor`, `Available` and `AvailableWhen`, followed by an authorization policy.
2. **Presetting the stage.** Inside a rehearsal, the preset (`Grants` and `Suspends`) sits on top of production's availability, so you can preview a feature for rehearsers without granting it to any real tenant.
3. **Order on a request.** The rehearsal is resolved first. Suspensions and gates are then evaluated in the context of the stage the request runs in.

## Where to go next

- [Availability gates](/arc/backend/csharp/availability/) for gating commands and queries.
- [Rehearsals](/arc/backend/csharp/rehearsals/) for declaring and selecting a stage.
- [Chronicle rehearsals and branches](/chronicle/rehearsals/) for how the event store keeps a stage apart.
- [Identity and tenancy](/identity-and-tenancy/) for who the caller is and which tenant the request belongs to, which both mechanisms depend on.
