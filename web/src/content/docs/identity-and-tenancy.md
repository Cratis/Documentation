---
title: How identity and tenancy work in Cratis
description: Follow a request from AuthProxy sign-in through tenant selection, Arc identity and membership checks, to the Chronicle namespace where a tenant's data lives.
---

Two questions come before any tenant data is touched: **who is this?** and **which tenant is this request for?** Cratis answers them at different points, in different products, and keeps them apart on purpose. Knowing the split tells you which product to configure when something is wrong, and which checks remain your application's job.

This page covers the whole path. The examples use Arc's .NET backend. Other backends share the boundaries but differ in enforcement, so check each backend's capability reference.

## The story in one picture

```mermaid
flowchart LR
    User["Browser or API client"] --> AP
    subgraph AP["AuthProxy (the edge)"]
        direction TB
        Authn["1. Authenticate<br/>OIDC or JWT bearer"]
        Tenant["2. Resolve the tenant<br/>host, claim, route or fixed"]
        Enrich["3. Enrich identity<br/>asks Arc /.cratis/me"]
        Authn --> Tenant --> Enrich
    end
    AP -->|"x-cratis-tenant-id + identity<br/>(optionally signed)"| Arc
    subgraph Arc["Arc (the backend)"]
        direction TB
        Trust["4. Accept the identity<br/>verify the signature"]
        Member["5. Membership<br/>may this caller use the tenant?"]
        Authz["6. Authorize<br/>may they run this operation?"]
        Trust --> Member --> Authz
    end
    Arc -->|"tenant id becomes the namespace"| Chron
    subgraph Chron["Chronicle"]
        Ns["7. Namespace<br/>events, observers, read models"]
        Place["8. Placement<br/>server, database, credentials"]
        Ns --> Place
    end
```

Each numbered step answers one question, and no step answers another's.

| Step | Question | Owner |
| --- | --- | --- |
| 1 | Who is the caller? | AuthProxy, against your identity provider |
| 2 | Which tenant is the request for? | AuthProxy tenant resolution, or an Arc tenant resolver |
| 3 | What does the UI need to know about this person? | Your application, through Arc's identity details |
| 4 | Can Arc trust the identity it received? | Arc, by verifying what AuthProxy forwarded |
| 5 | May this caller use this tenant? | Your application |
| 6 | May this caller run this command or query? | Arc authorization |
| 7 | Where do this tenant's events live? | Your namespace resolver; with Arc, the tenant id |
| 8 | Which server, database and credentials hold that namespace? | Chronicle, or your platform through storage connection resolution |

## At the edge: AuthProxy

AuthProxy is a reverse proxy that sits in front of your backend and frontend services. It authenticates the request, resolves the tenant, enriches the identity and then forwards the request with the tenant and identity attached.

- **Authentication** uses OpenID Connect or OAuth 2.0, single or multi-provider, plus JWT bearer. An unauthenticated request is challenged or sent to a provider-selection page. A claim requirement, such as a role or a GitHub team, can gate who gets in at all.
- **Tenant resolution** reads the tenant from the host, a subdomain, a claim, the route or a fixed value, with optional remote verification. When a person belongs to several tenants, a [tenant selection](/authproxy/configuration/tenant-selection/) page lets them choose.
- **Identity enrichment** calls the `/.cratis/me` endpoint on your service. The answer decides admission and fills the readable identity cookie with your application's details.

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as AuthProxy
    participant I as Identity provider
    participant A as Arc backend
    B->>P: Request
    P->>I: Sign in (OIDC)
    I-->>P: Authenticated session
    P->>P: Resolve the tenant
    P->>A: GET /.cratis/me
    A-->>P: Identity details, or reject
    P->>A: Forward request with tenant id and identity
    A-->>B: Result
```

AuthProxy is a plain ASP.NET Core service, so it also works in front of backends that are not Arc. See the [AuthProxy configuration](/authproxy/configuration/) for each concern.

## At the backend: Arc

Arc separates identity enrichment from authorization and from tenant isolation.

- **Identity.** Authentication establishes who the caller is. Identity details add application data, such as a display name or a role, so the UI has context. You supply them by implementing `IProvideIdentityDetails<TDetails>`, which receives the user's id, name and claims and looks the person up in your own data. See [understanding identity and access](/arc/understanding-identity-and-access/).
- **Trusting the identity.** Behind AuthProxy, Arc can require that forwarded identity headers carry a signature. Signing is opt-in and off by default. A verified signature attests the identity and its bindings to the method and path. It does not attest tenant membership or authorization, so those checks still run. See [signed forwarded identity](/arc/backend/csharp/asp-net-core/signed-forwarded-identity/).
- **Tenant context.** Arc resolves the tenant id for the request and exposes it to your code through the [tenant context](/arc/backend/csharp/tenancy/tenant-context/). Resolvers read the id from a header, a claim, a subdomain or other sources; use the development resolver only locally.
- **Membership.** Selecting a tenant does not prove the caller may use it. Register an application-owned [`ITenantMembership`](/arc/backend/csharp/tenancy/membership/) check, or enforce the boundary at a trusted ingress. Treat headers, query parameters and subdomains as candidate selections, never as permission.
- **Authorization.** Whether the caller may run a given command or query is a separate decision, made by Arc's authorization before the handler runs.
- **Switching.** A caller may move between the tenants they belong to only when `AllowTenantSwitching` is on. It is off by default.

[Rehearsals](/availability-and-rehearsals/) reuse this machinery. A rehearsal is addressed next to the tenant, and selecting one passes through the same AuthProxy confirmation.

## At the store: Chronicle

Chronicle separates tenant data through **namespaces**, logical partitions inside an event store. With Arc's Chronicle integration, the tenant id becomes the namespace name, and Arc's default tenant maps to Chronicle's `Default` namespace.

```mermaid
flowchart TD
    Tenant["Tenant acme"] --> Ns["Namespace acme in event store Orders"]
    Ns --> Events["Events and observer state<br/>Orders+es+acme"]
    Ns --> RM["Read models<br/>Orders+acme"]
    Default["Default tenant"] --> DNs["Namespace Default"]
    DNs --> DEvents["Orders+es+Default"]
    DNs --> DRM["Read models: Orders"]
```

The names above are MongoDB's defaults. PostgreSQL and SQL Server prefix them with the configured cluster database. Event types and observer definitions stay shared at the event store level, and a namespace is created on first use.

A namespace is a partition, not a permission. A namespace name is never proof of authorization, so check the caller's access before any tenant data is read or written. If your application requires a named tenant, reject an unset or default tenant instead of letting it reach `Default`.

**Placement** is a separate decision from isolation. By default Chronicle derives database names from the event store and namespace on one configured server. When your platform provisions tenant databases or issues their credentials, use storage connection resolution to answer, per namespace, which connection to use. See [Chronicle tenancy](/chronicle/tenancy/).

## Vocabulary that does not mix

Several words sound alike and name different things. Keep them apart in code, labels and storage.

| Term | Meaning | Owner |
| --- | --- | --- |
| Tenant | The product's group and data scope | The application |
| Workspace | The product-facing name for a tenant in the shared Identity contract | The product |
| Organization | In Studio, the team scope. The cross-product platform organization is planned | Studio; planned for the platform |
| Namespace | A Chronicle partition inside one event store | The installation's tenant-to-namespace mapping |
| Rehearsal | A stage inside production, addressed as a namespace next to the tenant's | The application |

See [Organization, workspace and namespace](/concepts/organization-workspace-namespace/) for the full vocabulary.

## What stays your job

Cratis moves identity, the tenant id and events through these steps for you. Four checks remain yours:

1. Verify tenant membership before reading or writing tenant data.
2. Resolve the storage namespace inside the application. Never accept a namespace from the caller.
3. Check live membership and roles on every request, not only at sign-in. A listed or selected tenant is not proof of membership.
4. Include the tenant id in cache keys, and carry it into logs and telemetry for investigation.

## Where to go next

- [Auth and compliance](/auth-and-compliance/) follows the same request on to personal-data encryption and subject erasure.
- [Arc tenancy](/arc/backend/csharp/tenancy/) and [tenancy end to end](/arc/backend/csharp/tenancy/end-to-end/) trace a tenant from request to storage across MongoDB, EF Core and Chronicle.
- [AuthProxy tenancy](/authproxy/configuration/tenancy/) configures resolution at the edge.
- [Chronicle tenancy](/chronicle/tenancy/) covers namespaces and placement.
- [Availability and rehearsals](/availability-and-rehearsals/) explains how a request changes what it sees of one deployment.
