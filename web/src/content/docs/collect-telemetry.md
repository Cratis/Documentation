---
title: Collect Cratis telemetry
description: Connect an application host and the Chronicle kernel to an OTLP receiver, inspect their signals, and prepare collection for production.
---

Connect your application and the Cratis Chronicle kernel to an OpenTelemetry Protocol (OTLP) receiver, then inspect each producer separately. This procedure uses a local receiver first; production collection needs additional controls described below.

You need a working Cratis application, access to its host configuration, and an OTLP receiver such as an Aspire dashboard or an OpenTelemetry Collector. If the application uses Chronicle, you also need access to the kernel's configuration. The examples below assume a receiver listening on **HTTP at `localhost:4318` using OTLP HTTP/protobuf**. Substitute your receiver's actual address and protocol.

:::caution[Keep the receiver private]
A local dashboard is a diagnostic tool, not a production telemetry backend. Keep it on a trusted development machine, restrict network exposure, and use test data. Do not expose an unauthenticated OTLP receiver or dashboard publicly.
:::

For names, privacy defaults and client differences, see the [observability reference](/observability/).

## 1. Choose a receiver and check its address

If you already use Aspire, open the dashboard from your AppHost and inspect its configured OTLP endpoint. Aspire can supply export settings to participating application services. **It does not automatically supply OTLP export settings to the Chronicle kernel container.** If you wire the kernel resource in an AppHost, check whether your Aspire version's `WithOtlpExporter` applies to it, and confirm in the dashboard that a `Chronicle` resource appears; this page has not verified that wiring.

For a new Aspire application, follow the [Cratis Aspire template guide](/templates/cratis-aspire/). Use the template's service-defaults setup rather than registering a second, competing telemetry provider. Otherwise, start an OTLP receiver using its maintained installation instructions before continuing.

### Run the Aspire dashboard locally

If you have no receiver yet, run the standalone [Aspire dashboard](https://learn.microsoft.com/en-us/dotnet/aspire/fundamentals/dashboard/overview) container. It mirrors the `aspire-dashboard` service in Chronicle's [Docker Compose](/chronicle/hosting/docker-compose/) example. This image tag is an exact pin chosen for this page; Chronicle's own examples use `latest`:

```bash
docker run --rm -d --name aspire-dashboard \
  -p 127.0.0.1:18888:18888 -p 127.0.0.1:4317:18889 \
  -e DOTNET_DASHBOARD_UNSECURED_ALLOW_ANONYMOUS=true \
  mcr.microsoft.com/dotnet/aspire-dashboard:13.4.2
```

The dashboard UI is on port `18888`, and its OTLP/gRPC receiver is published on host port `4317`. Both bind to loopback because anonymous access is for a trusted local machine only; never publish them.

This receiver speaks gRPC, so point each producer at it with the gRPC protocol instead of the `4318` HTTP example used elsewhere in this page:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc
```

For a kernel running in a container, `localhost` is the container itself. Use `http://host.docker.internal:4317` where your runtime provides it, or put the kernel and the dashboard on one container network and use `http://aspire-dashboard:18889`. Chronicle's Compose example also sets `ALLOW_UNSECURED_TRANSPORT=true` on the dashboard for the Compose-network path.

Open `http://localhost:18888`. Check the **Resources**, **Traces**, **Metrics** and **Structured logs** views for both `service.name` values, then do the small operation in step 4. Stop the dashboard with `docker stop aspire-dashboard`.

Match the producer's protocol to the receiver:

| Protocol | Common receiver port | Endpoint shape |
| --- | --- | --- |
| OTLP gRPC | `4317` | Receiver address, without an HTTP signal path |
| OTLP HTTP/protobuf | `4318` | Base URL for global configuration; `/v1/traces`, `/v1/metrics`, or `/v1/logs` for signal-specific URLs |

These ports are conventions, not discovery. A dashboard can advertise different ports. For a containerized producer, `localhost` refers to that container, not your host or another collector container. Use an address reachable from each producer.

## 2. Enable the application host's SDK

Use the setup guide for the host that runs your application:

- **.NET:** install `Cratis.OpenTelemetry` and register `AddCratisOpenTelemetry` as described in [Fundamentals OpenTelemetry](/fundamentals/csharp/opentelemetry/). The helper subscribes to Cratis traces and meters and configures OpenTelemetry logging. The environment-variable configuration below follows `Cratis.OpenTelemetry` 7.39.1.
- **TypeScript:** initialize the Node SDK before importing the Chronicle client. Configure a context manager, propagator and exporters in the host; follow [TypeScript observability](/chronicle/clients/typescript/observability/).
- **Kotlin / Java:** configure the host OpenTelemetry SDK and the `io.cratis.chronicle` scope using [Kotlin tracing](/chronicle/clients/kotlin/guides/tracing/). Do not expect the .NET metric inventory.
- **Elixir:** follow [Elixir observability](/chronicle/clients/elixir/observability/) to configure the OpenTelemetry SDK and exporter. Native `:telemetry` measurements need an application-owned bridge if you want OTel metrics.

For a .NET application using the shared helper, set these variables in the shell that will launch the application, or in that application's launch environment:

```bash
export OTEL_SERVICE_NAME=library-api
export OTEL_RESOURCE_ATTRIBUTES=service.namespace=library,deployment.environment.name=development
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
```

Then start or restart the application with its normal run command. These settings select the receiver; they do not install an SDK into an application that has none. The helper adds the appropriate HTTP path for each signal. If you use a signal-specific endpoint instead, include its full path, for example `http://localhost:4318/v1/traces` for `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`.

Check for conflicting configuration: nonblank environment values override host configuration, and signal-specific settings override common fallbacks.

## 3. Configure the Chronicle kernel separately

Skip this step if your application does not use Chronicle. Set these variables in the kernel's process or container environment, separately from the application:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
```

Restart the kernel after changing its environment. Chronicle 19.260.0 registers each signal's exporter only when a common or corresponding signal-specific endpoint is configured. Do not put an `OpenTelemetry.OtlpEndpoint` section in `chronicle.json`: kernel producer settings and SDK exporter settings are separate.

Use a receiver address reachable **from the kernel**. A containerized kernel usually cannot use the same localhost address as an application running directly on your machine. For an Aspire-managed kernel, supply OTLP environment variables to the container explicitly; application service defaults alone are insufficient. See the [kernel configuration reference](/chronicle/hosting/configuration/open-telemetry/) for producer options.

The application should appear under `library-api` and the kernel under `Chronicle` unless you override their resource names. Seeing only one resource is a reason to check that producer's configuration, not to reinstall instrumentation in the other.

## 4. Generate and inspect a small operation

Use test data and perform one operation your application already supports: execute a command, query a read model, or append an event. If there is a reactor or reducer, let it process the event too. Allow time for batched export, then inspect:

1. **Traces:** select the application resource. For Arc .NET, look for command or query spans such as `cratis.arc.command.execute` or `cratis.arc.query.perform`. For a Chronicle client, use the names in its product reference; Kotlin uses a different naming scheme.
2. **Metrics:** look for the corresponding counter or duration distribution after an instrumented operation. A registered meter with no measurements is not evidence of an exporter failure. The .NET client in Chronicle 19.260.0 has no client meters; Elixir emits native telemetry events and Kotlin supplies tracing. None should be expected to reproduce the kernel's metric set.
3. **Logs:** inspect an application log emitted during the operation. Where the host supports it, use its trace/span IDs or correlation ID to find related activity. Check that test payloads, credentials and identity claims did not enter telemetry.
4. **Kernel:** select `Chronicle` separately and check for server-side activity. Do not expect a single continuous trace from append through later asynchronous observer processing: durable trace context is not currently guaranteed. Use the correlation ID to locate related work.

### If a signal is missing

| Symptom | Check first |
| --- | --- |
| Nothing arrives | Receiver is running; endpoint is reachable from the producer; protocol and port agree; SDK/exporter was installed before operations ran. |
| Application arrives, kernel does not | OTLP endpoint variables in the kernel environment and container networking. Application OTLP variables do not establish kernel export. |
| Kernel arrives, application does not | Host SDK registration, endpoint selection and scope subscriptions. |
| Metrics/logs arrive but traces do not | Host sampling policy, scope subscription, and whether the operation actually creates a span. |
| HTTP export reports a missing route | A signal-specific endpoint may be missing `/v1/traces`, `/v1/metrics`, or `/v1/logs`; verify the receiver's HTTP routes. |
| A client has no expected metric | Compare that client's supported signals and installed version, not another language's inventory. |
| Append and reactor are separate traces | This can be the expected asynchronous boundary; correlation IDs and trace IDs have different purposes. |

## 5. Move collection to production

Keep instrumentation in the application, but replace local dashboard settings with your deployment's receiver configuration. An OpenTelemetry Collector can receive OTLP and forward it to your chosen backends. Cratis does not require a particular vendor.

Before rollout:

- **Protect transport and access.** Use TLS and receiver authentication where required. Supply exporter credentials through your deployment's secret mechanism, not committed configuration or telemetry attributes.
- **Separate services and environments.** Keep service names stable and attach deployment/version resource attributes. Confirm that each producer reaches the intended collector rather than a developer endpoint.
- **Control data before export.** Choose event-source ID handling for each client explicitly, review exception/log contents, and remove payloads and identity data. Never use event-source or correlation IDs as metric labels.
- **Set sampling and retention deliberately.** Choose a trace sampling policy for the workload; give logs, traces and metrics appropriate retention and access policies. Validate both successful and failed operations.
- **Size sampling from a measured span rate.** Use `OTEL_TRACES_SAMPLER=parentbased_traceidratio` with an explicit `OTEL_TRACES_SAMPLER_ARG`, based on the span rate you measured. A ratio is not a rate limit, and parent-based sampling can raise the effective rate when an upstream service samples more than you expect.
- **Keep framework-internal spans off unless budgeted.** The kernel's `Telemetry:OrleansTracing` and `Telemetry:GrpcClientTracing` default to false; turn them on only for a bounded investigation.
- **Bound metric series.** The kernel's `Telemetry:MetricSeriesLimit` is 500, or 1000 when `Telemetry:MongoDBCommandMetrics` is enabled. For .NET hosts using `Cratis.OpenTelemetry`, `EnableMetricViews` and `MetricCardinalityLimit` (default 2000) apply. When a limit is exceeded, measurements fold into a series that carries only `otel.metric.overflow=true` and cannot be attributed, so raise the limit before you reach it.
- **Protect shared collectors.** Put a memory limiter and sized queues in the collector so that a trace backend overload does not take down log and metric delivery on a shared collector. This is general guidance prompted by the production rollout findings in the [OpenTelemetry convention ADR](https://github.com/Cratis/Architecture/blob/main/decisions/0001-opentelemetry-convention.md), which show a collector running out of memory under trace load. The ADR does not prescribe collector settings, and these are not product defaults.
- **Plan for receiver failure.** Configure and monitor collector queues, retry behavior, memory limits and dropped data. Do not assume library instrumentation guarantees durable telemetry delivery.
- **Verify the deployed route.** Repeat the small-operation check against the production collection path with approved non-sensitive test data, including kernel and application resources separately.

Receiver deployment, backend storage, retention and operational monitoring remain your responsibility. Continue with [production readiness](/production-readiness/) for the broader application checklist.
