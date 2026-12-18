---
title: Observability in Cratis
description: Look up Cratis telemetry scopes, metrics, privacy boundaries, and export responsibilities across the application host and Chronicle kernel.
---

Cratis telemetry describes command, query, event-store, and observer operations through traces, metrics, and logs. **Your application and the Cratis Chronicle kernel are separate telemetry producers**: configuring one does not configure the other. Use [Collect telemetry](/collect-telemetry/) to connect them to a receiver.

This reference covers shared conventions and product differences. Product references own the detailed span, metric, and attribute inventories; names defined in a registry do not necessarily have an active recording site.

## Signals and ownership

| Signal | What it answers | Collection responsibility |
| --- | --- | --- |
| Traces | Which operations ran, how long they took, and which failures they encountered | The host installs an SDK, subscribes to instrumentation scopes, selects sampling, and exports spans. |
| Metrics | How often operations happen and how their duration or outcomes change | The host subscribes to meters and exports measurements. Not every client supplies meters. |
| Logs | What a component reported about an operation | The host configures logging providers, filtering, redaction, and export. Structured logs are not automatically exported by enabling traces. |

Cratis Fundamentals supplies shared .NET registration. Arc and Chronicle client libraries supply instrumentation; they do not choose your application's telemetry backend. The Chronicle kernel configures its own SDK and exporters.

## Instrumentation scope index

An instrumentation scope identifies a library. It is distinct from the resource attribute `service.name`, which identifies the running service. Release status is as of Chronicle 19.260.0, Arc 25.72.0 and `Cratis.OpenTelemetry` 7.39.1; check the version you run.

| Producer | Tracing scope | Meters | Release status | Inventory lives in |
| --- | --- | --- | --- | --- |
| Fundamentals .NET | `Cratis.*` subscription through the shared registration | `Cratis.*` subscription | Released (7.39.1). `Cratis.OpenTelemetry` provides `AddCratisOpenTelemetry` and standard OTLP configuration. It is a registration helper, not an event-store meter. | [Fundamentals OpenTelemetry](/fundamentals/csharp/opentelemetry/) |
| Arc .NET | `Cratis.Arc` | `Cratis.Arc`; `Cratis.Arc.MongoDB` when you use the Arc MongoDB package | Released (25.72.0). The application supplies the exporter. | [Arc .NET observability](/arc/backend/csharp/observability/) |
| Arc TypeScript | `Cratis.Arc` | `Cratis.Arc`; `Cratis.Arc.MongoDB` for Arc-owned MongoDB clients | Released (1.13.0). The host owns the OpenTelemetry SDK. | [Arc TypeScript observability](/arc/backend/typescript/observability/) |
| Arc Kotlin / Java | None. Arc publishes Micrometer observations `arc.command`, `arc.query`, `arc.observable.query`, `arc.authentication` and `arc.identity.details`. | Through the host's Micrometer registry | Released. The host's Micrometer tracing or OpenTelemetry bridge decides what is exported; a `Cratis.*` subscription does not cover it. | [Arc Kotlin observability](/arc/backend/kotlin/guides/observability/) |
| Arc Elixir | No built-in OTel scope. Arc emits `:telemetry` events and sets Logger metadata. | None built in | Released. The host supplies any bridge. | [Arc Elixir observability](/arc/backend/elixir/observability/) |
| Arc Python | None. Arc has no metrics or traces of its own and logs through `logging` under `cratis_arc`. | None | Released | [Arc Python limits](/arc/backend/python/limits-and-gaps/) |
| Arc Go | None. Arc has no OpenTelemetry dependency; a recipe adds `otelhttp`. | None | Released | [Arc Go OpenTelemetry recipe](/arc/go/backend/go/recipes/opentelemetry/) |
| Chronicle kernel | `Cratis.Chronicle`. Orleans sources only when `Telemetry:OrleansTracing` is true (default false). | `Cratis.Chronicle`, `Cratis.Chronicle.Federation`, `Microsoft.Orleans`, `Grpc.AspNetCore.Server` | Released (19.260.0). Exporters are configured separately from clients. | [Telemetry names](/chronicle/hosting/configuration/telemetry-names/), [federation](/chronicle/hosting/configuration/federation/) |
| Chronicle .NET client | `Cratis.Chronicle.Client` | None | Released. The application supplies the exporter. | [Client tracing](/chronicle/hosting/client-tracing/) |
| Chronicle TypeScript | `Cratis.Chronicle.Client`. The historical `@cratis/chronicle` scope is no longer emitted. | Client metrics | Released (6.91.0). The host supplies SDK, context management and exporters. | [TypeScript observability](/chronicle/clients/typescript/observability/) |
| Chronicle Kotlin / Java | `io.cratis.chronicle` | None built in | Released (7.19.1). Uses host-supplied OpenTelemetry. | [Kotlin tracing](/chronicle/clients/kotlin/guides/tracing/) |
| Chronicle Elixir | `Cratis.Chronicle.Client` for OTel spans | Native `:telemetry` events, not OTel instruments | Released (5.6.2). The host supplies the SDK and exporter. | [Elixir observability](/chronicle/clients/elixir/observability/) |
| Chronicle Go | No built-in scope. The `recipes/otelgrpc` consumer recipe attaches `otelgrpc.NewClientHandler` through `WithGRPCStatsHandler`. | None | Released (0.33.1). The recipe is its own unpublished module, so copy it rather than import it. | [Chronicle.Go recipe](https://github.com/Cratis/Chronicle.Go/blob/main/recipes/otelgrpc/README.md) |
| Chronicle Python | None | None | Released (1.0.0). Its feature coverage lists OpenTelemetry as not yet supported; do not assume parity. | [Feature coverage](https://github.com/Cratis/Chronicle.Python/blob/main/Documentation/feature-coverage.md) |
| Chronicle Dapr | `Cratis.Chronicle.Dapr` | `Cratis.Chronicle.Dapr` | **Unreleased: no published release.** | Repository documentation |
| Chronicle Wolverine | `Cratis.Chronicle.Wolverine` | `Cratis.Chronicle.Wolverine` | **Unreleased: no published release.** Verify its package before subscribing. | Repository documentation |

A `Cratis.*` subscription covers the Cratis-prefixed scopes. It does not cover `io.cratis.chronicle`, `Microsoft.Orleans` or `Grpc.*`; subscribe to those by name.

Dapr telemetry is unreleased work. Do not configure a released adapter on the assumption that planned spans and meters are already available.

### Span names and attribute keys

The convention uses lowercase dotted operation names and duration measurements in **seconds**. Existing clients do not all implement that convention identically.

Span names by producer, with the naming mode noted:

| Producer | Span names |
| --- | --- |
| Arc .NET (9) | `cratis.arc.command.execute`, `.validate`, `.filter`, `.authorize`, `.provide`, `.handle`; `cratis.arc.validator.invoke`; `cratis.arc.query.perform`, `cratis.arc.query.push` |
| Arc TypeScript (9) | `cratis.arc.command.execute`, `.validate`, `.filter`; `cratis.arc.query.perform`, `.filter`, `.subscribe`; `cratis.arc.http.handle`; `cratis.arc.identity.resolve`; `cratis.arc.query.emission` (deprecated: emissions are counted, no longer traced) |
| Chronicle kernel (5) | `cratis.chronicle.event_sequence.append`, `.append_many`; `cratis.chronicle.observer.handle`; `cratis.chronicle.appended_events_queue.enqueue`, `.dispatch` |
| Chronicle .NET client | Legacy mode (default): `client.event_sequence.append`, `client.event_sequence.append_many`, `client.reactor.handle`, `client.reducer.handle`, `client.unit_of_work.commit`, `client.unit_of_work.rollback`. Convention mode: the same operations under the prefix `cratis.chronicle.client.`. |
| Chronicle TypeScript | Convention names such as `cratis.chronicle.client.event_sequence.append` and `.append_many`. The older `chronicle.event_sequences.*` names remain as deprecated constants only. More are in the product page. |
| Chronicle Kotlin / Java | `Chronicle append <EventType>`, `Chronicle appendMany`, `Chronicle observe <EventType>`, `Chronicle observe batch <method>`, `Chronicle reduce <EventType>`, `Chronicle reduce batch <method>` (more in the product page) |
| Chronicle Elixir (7) | `cratis.chronicle.client.event_sequence.append`, `.append_many`, `.compensate`; `cratis.chronicle.client.reactor.handle`, `.handle_batch`; `cratis.chronicle.client.reducer.reduce`, `.reduce_batch` |

Metric inventories stay in the product pages because they are large and change with each release. The kernel's mappings between legacy and convention metric names are in [telemetry names](/chronicle/hosting/configuration/telemetry-names/). Arc .NET's primary instruments are `cratis.arc.command.duration` (`s`), `cratis.arc.command.outcomes` (`{command}`), `cratis.arc.query.duration` (`s`) and `cratis.arc.query.subscriptions` (`{subscription}`).

Convention attribute keys, by producer:

| Key | Kernel | .NET client | TypeScript | Elixir | Kotlin equivalent |
| --- | --- | --- | --- | --- | --- |
| `cratis.correlation_id` | yes | yes | yes | yes | `arc.correlation_id` in Arc MDC only |
| `cratis.event_store.name` | yes | yes | yes | yes | `chronicle.event_store` |
| `cratis.event_store.namespace` | yes | yes | yes | yes | `chronicle.namespace` |
| `cratis.tenant.id` | yes | no | no | no | none; Arc .NET also emits it |
| `cratis.event_sequence.id` | yes | yes | yes | yes | `chronicle.event_sequence_id` |
| `cratis.event_sequence.number` | yes | not seen | yes | no | `chronicle.sequence_number` |
| `cratis.event_type.id` | yes | yes | yes | yes | `chronicle.event_type` |
| `cratis.event_type.generation` | yes | not seen | yes | no | none |
| `cratis.event_source.type` | yes | not seen | yes | no | none |
| `cratis.event_source.id` | yes, subject to the privacy setting | yes, subject to the privacy setting | only when enabled | only when enabled | `chronicle.event_source_id`, always |
| `cratis.event.count` | yes | yes | yes | yes | `chronicle.event_count` |
| `cratis.observer.id` | yes | not seen | no | yes | `chronicle.observer_id` |
| `cratis.observer.type` | yes | not seen | no | no | none |
| `cratis.replay` | yes | not seen | no | no | `chronicle.is_replay` |
| `cratis.retry.attempt` | yes | not seen | no | no | none |

"Not seen" means the key is not set in the client source this page was checked against; the product page is authoritative. Kernel spans also emit the older keys `cratis.eventsource.id`, `cratis.eventsource.type`, `cratis.eventstore.name`, `cratis.eventstore.namespace`, `cratis.eventsequence.id`, `cratis.eventtype.id` and `cratis.connection.id`. The .NET client in legacy mode also sets `event_source_id` and `event_sequence_id`. Kotlin uses only `chronicle.*` keys. Query on the convention keys, and expect both forms on kernel spans.

The TypeScript compatibility metrics API accepts legacy millisecond inputs and bridges canonical seconds. Do not convert those inputs twice or record the same measurement through both APIs. The kernel defaults to Legacy metric naming; Convention and Both are optional. Both exports two names for a measurement, not two measurements to sum. See the [name mappings](/chronicle/hosting/configuration/telemetry-names/). Some newer instruments are convention-only even in Legacy mode.

## Resource identity and export configuration

Set a stable `service.name` for each application and a `service.version` that identifies its deployment. The kernel's resource uses `service.name=Chronicle`. Distinguish environments with resource attributes rather than adding request-specific identifiers to every metric.

For .NET application hosts using `Cratis.OpenTelemetry` 7.39.1:

- `OTEL_SERVICE_NAME` supplies the application service name.
- `OTEL_RESOURCE_ATTRIBUTES` supplies comma-separated resource attributes.
- `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_PROTOCOL` configure the shared destination and protocol.
- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` override the destination for their signal. Corresponding signal-specific protocol and header settings are supported.
- With `http/protobuf`, a global endpoint gets `/v1/traces`, `/v1/metrics`, or `/v1/logs` appended. A signal-specific endpoint is used as supplied; include its full path.

Nonblank environment values override host configuration. Signal-specific settings take precedence over common fallbacks. When no endpoint is configured, the helper installs no OTLP exporter. It does not silently export to localhost.

The **kernel** also gates each exporter on the presence of a common or signal-specific OTLP endpoint. Set standard `OTEL_*` variables in the kernel process or container environment separately. Its `chronicle.json` `Telemetry` section controls producer behavior such as metric naming, identifier handling and optional Orleans/gRPC tracing; it is not an exporter endpoint section. See [kernel telemetry configuration](/chronicle/hosting/configuration/open-telemetry/).

### Sampling

Choose sampling in each producer's SDK. The shared .NET helper supports `OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG`, with `parentbased_always_on` as its default. TypeScript, JVM and Elixir applications need their own SDK configuration. The kernel's framework-internal spans are separate again: Orleans tracing (`Telemetry:OrleansTracing`) and gRPC client tracing (`Telemetry:GrpcClientTracing`) are both off by default. Do not assume an application's sampling settings are inherited by the kernel.

Sampling can omit spans while metrics and logs still arrive. For a bounded local check, use a sampler that records the test operations; select a production policy based on traffic, cost, and diagnostic needs. Sampling is not a substitute for removing sensitive fields.

## Correlation is not persisted trace context

Cratis correlation IDs join related operations and events at the application level. They are not W3C trace IDs. Current telemetry does **not** guarantee that appending an event creates a trace parent that is persisted and restored when a reactor or reducer handles that event later. Durable trace context is tracked in [Chronicle #4417](https://github.com/Cratis/Chronicle/issues/4417).

Where supported, outgoing calls propagate W3C trace context. Transport propagation is not evidence of a stored append-to-observer parent. Use the correlation ID to find related work when present; do not assume every client span carries it.

The TypeScript client permits only `cratis.correlation_id` in propagated baggage. Do not treat this as permission to place event-source IDs, identities or application payloads in baggage across the stack.

### Logs and correlation

Logs are a separate signal with their own exporter and gating.

- The .NET helper exports logs only when a common or logs-specific OTLP endpoint is configured. It includes logging scopes and the formatted message, and keeps `exception.type` while dropping the exception message and stack trace, unless you set `CratisOpenTelemetryOptions.IncludeExceptionDetails` (default `false`).
- The OpenTelemetry .NET SDK attaches `trace_id` and `span_id` to a log record written while a span is active. This comes from the SDK, not from Cratis code, so check it in your backend rather than assuming it.
- The Chronicle kernel exports logs only when a common or `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` endpoint is set.
- Arc for Kotlin sets the correlation ID in MDC under `arc.correlation_id`, and Arc for Elixir sets Logger metadata `:arc_correlation_id`. Add those to your log format to find related entries.

Redact before formatting. A formatted log message cannot be reliably redacted afterwards, because the sensitive value is already part of the text. Do not log what a span already shows: operation names, outcomes and the identifiers above belong in span attributes.

## Privacy and metric cardinality

Never send credentials, authentication headers, event payloads or personal data to a collector merely to make diagnosis easier. A collector and a dashboard receive operational data and need access controls and retention limits of their own.

The shared direction is **Raw / Hashed / Omitted** handling of opaque event-source IDs. Shipped defaults differ by producer:

| Producer | Default | Options | Configuration |
| --- | --- | --- | --- |
| Chronicle kernel | Hashed, using an implicit per-process key | Raw, Hashed, Omitted | `Telemetry:EventSourceIdTracing`, `Telemetry:EventSourceIdHashKey` |
| Chronicle .NET client | **Raw** | Raw, Hashed, Omitted | `ChronicleTelemetryOptions.EventSourceIdTracing` through `WithTelemetry`, plus `EventSourceIdHashKey` |
| Chronicle TypeScript | Omitted | raw or HMAC | `eventSourceId: { mode: 'raw' }` or `{ mode: 'hmac', key }` |
| Chronicle Elixir | Omitted | opt in | `config :cratis_chronicle, trace_event_source_id: true` |
| Chronicle Kotlin / Java | Always recorded as `chronicle.event_source_id`, and full exceptions are recorded | none | none |

The kernel's implicit default can generate a process-lifetime key; explicitly choosing Hashed requires a valid key of at least 32 characters. Supply keys through deployment configuration, not checked-in JSON. See [identifier handling](/chronicle/hosting/configuration/telemetry-identifiers/). Do not assume the newer .NET redaction or naming rules apply to Kotlin.

The text of [ADR 0001](https://github.com/Cratis/Architecture/blob/main/decisions/0001-opentelemetry-convention.md) D7 still says event source ID is off by default, while the [accepted amendment on Architecture#33](https://github.com/Cratis/Architecture/issues/33#issuecomment-6395359677) (2026-10-25) makes Raw the default. Products do not yet agree with either, so configure each producer explicitly instead of relying on its default.

Keep identifiers that identify people pseudonymous even when raw opaque IDs are allowed. Hashing makes an identifier stable and linkable; it does not remove the need for data protection.

**Event-source IDs, partition IDs and correlation IDs are not metric dimensions.** Use bounded operation dimensions such as outcome, transport and command/query type. Arc uses keys such as `cratis.arc.command.type`, `cratis.arc.command.outcome` and `cratis.arc.query.transport`; Chronicle convention keys include `cratis.event_store.name`, `cratis.event_store.namespace` and `cratis.event_sequence.id`. Avoid adding unbounded identifiers, payload values, batch sizes or exception messages as metric labels. Review event-store, namespace and event-type dimensions against the cardinality of your deployment too.

Arc's operation spans carry command/query context and correlation; exception events expose exception type rather than message or stack. That does not sanitize arbitrary application log messages or every third-party SDK exception. Kernel trace identifier shaping likewise does not guarantee log redaction.

## Product references

Use these inventories and setup guides for your installed product version:

- [Fundamentals OpenTelemetry registration](/fundamentals/csharp/opentelemetry/) — shared .NET SDK setup and OTLP configuration.
- [Arc .NET observability](/arc/backend/csharp/observability/) — command/query spans, metrics, structured scopes and redaction.
- [Chronicle client tracing](/chronicle/hosting/client-tracing/) — client operations and trace relationships.
- [Chronicle telemetry names](/chronicle/hosting/configuration/telemetry-names/) — legacy/convention mappings and metric dimensions.
- [Chronicle kernel OpenTelemetry](/chronicle/hosting/configuration/open-telemetry/) — server instrumentation and export.
- [Chronicle TypeScript observability](/chronicle/clients/typescript/observability/) — Node host setup, diagnostics and metric compatibility.
- [Chronicle Kotlin tracing](/chronicle/clients/kotlin/guides/tracing/) — JVM scope and SDK integration.
- [Chronicle Elixir observability](/chronicle/clients/elixir/observability/) — spans, native telemetry events and privacy options.
- [Chronicle federation](/chronicle/hosting/configuration/federation/) — the kernel's `Cratis.Chronicle.Federation` meter belongs to this feature.
- [Arc TypeScript observability](/arc/backend/typescript/observability/) — `Cratis.Arc` spans and metrics for Node hosts.
- [Arc Kotlin observability](/arc/backend/kotlin/guides/observability/) — Micrometer observations and MDC correlation.
- [Arc Elixir observability](/arc/backend/elixir/observability/) — `:telemetry` events and Logger metadata.
- [Arc Python limits and gaps](/arc/backend/python/limits-and-gaps/) — what Arc for Python does not emit.
- [Arc Go OpenTelemetry recipe](/arc/go/backend/go/recipes/opentelemetry/) — `otelhttp` around an Arc host.
