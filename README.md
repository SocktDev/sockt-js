# Sockt TypeScript/JavaScript SDK

Official TypeScript/JavaScript SDK for managing Sockt sandboxes.

**Package:** `@sockt/client` · **Version:** 0.2.0 · **Requires:** Node.js 18+

See also: [Python SDK (`sockt`)](../python-sockt/README.md)

---

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Authentication](#authentication)
- [Core Concepts](#core-concepts)
- [API Reference](#api-reference)
  - [ComputeClient](#computeclient)
  - [Sandbox](#sandbox)
  - [ShellSession](#shellsession)
  - [Models](#models)
  - [Errors](#errors)
- [Configuration](#configuration)
- [Examples](#examples)
- [REST API Endpoints](#rest-api-endpoints)
- [Troubleshooting](#troubleshooting)

---

## Installation

```bash
npm install @sockt/client
```

From source:

```bash
npm install
npm run build
```

**Dependencies:** `ws` (^8.18.0) for Node.js WebSocket support

---

## Quick Start

```typescript
import { ComputeClient } from "@sockt/client";

const client = new ComputeClient({ apiKey: "sockt_live_..." });
const sandbox = await client.createSandbox({ tier: "nano" });
await sandbox.waitUntilRunning();

const result = await sandbox.execSync("echo hello");
console.log(result.stdout);

await sandbox.terminate();
```

---

## Authentication

The SDK supports two authentication methods corresponding to two billing models:

### API Key (Credits Billing)

Format: `sockt_live_...`

Used for prepaid USD credits billing. Obtain from the Sockt dashboard.

```typescript
const client = new ComputeClient({ apiKey: "sockt_live_abc123" });
```

### Sandbox Token (Lightning Billing)

Format: `sbx_...`

Per-sandbox token returned when creating a Lightning-billed sandbox. Scoped to a single sandbox.

```typescript
const client = new ComputeClient({ sandboxToken: "sbx_abc123" });
const sandbox = await client.getSandbox("sandbox-id-here");
```

### Environment Variables

| Variable | Description | Used When |
|----------|-------------|-----------|
| `SOCKT_API_KEY` | API key for credits billing | Constructor `apiKey` not provided |
| `SOCKT_SANDBOX_TOKEN` | Sandbox token for Lightning billing | Constructor `sandboxToken` not provided |
| `SOCKT_API_URL` | API base URL override | Constructor `baseUrl` not provided |

**Priority:** Constructor parameter > Environment variable > Default

```bash
export SOCKT_API_KEY="sockt_live_abc123"
export SOCKT_API_URL="https://api.sockt.dev"
```

```typescript
const client = new ComputeClient();  // reads from env automatically
```

---

## Core Concepts

### Sandbox Lifecycle

```
creating → starting → running → paused → terminated
                         ↓                    ↑
                         └────────────────────┘
                              (also: failed)
```

| State | Description |
|-------|-------------|
| `starting` | Pod is being provisioned (30-90 seconds) |
| `running` | Ready for commands, files, and shell access |
| `paused` | Compute stopped (no billing), can be resumed |
| `terminated` | Permanently destroyed |
| `failed` | Provisioning or runtime error |

### Billing Methods

**Credits (Prepaid USD)**
- Requires API key (`sockt_live_...`)
- Automatic deduction from account balance
- Sandbox pauses if balance depleted — top up and resume
- Unused allocation refunded on terminate

**Lightning Network (Pay-as-you-go)**
- No account required (anonymous)
- Returns BOLT11 invoice on create — pay to start sandbox
- Receives a `sandbox_token` (`sbx_...`) for subsequent operations
- New invoices generated when balance runs low
- Events fired: `pending_invoice`, `low_balance`, `out_of_balance`
- Optional refund to Lightning address on terminate

### Polling Model

Command execution is asynchronous:
1. `exec()` submits the command and returns an `Execution` with an ID
2. `execResult()` polls for output chunks
3. Repeat until status is `completed`, `failed`, or `cancelled`

The convenience method `execSync()` handles this polling loop automatically.

---

## API Reference

### ComputeClient

The main entry point for creating and managing sandboxes.

#### Constructor

```typescript
interface ComputeClientOptions {
  apiKey?: string;
  sandboxToken?: string;
  baseUrl?: string;
  timeoutMs?: number;  // default: 120000
}

new ComputeClient(opts?: ComputeClientOptions)
```

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `apiKey` | string | `SOCKT_API_KEY` env | API key for credits billing |
| `sandboxToken` | string | `SOCKT_SANDBOX_TOKEN` env | Sandbox token for Lightning |
| `baseUrl` | string | `https://api.sockt.dev` | API base URL |
| `timeoutMs` | number | 120000 | HTTP request timeout (milliseconds) |

---

#### listTiers()

List available sandbox tiers with pricing.

```typescript
const tiers: Tier[] = await client.listTiers();
```

**Returns:** List of `Tier` objects with pricing in sats and USD.

---

#### createSandbox()

Create a new sandbox.

```typescript
const sandbox: Sandbox = await client.createSandbox({
  tier: string;
  billingMethod?: string;
  prepaidSats?: number;
  initialCreditsCents?: number;
  label?: string;
});
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `tier` | string | Tier name (e.g., `"nano"`, `"micro"`, `"small"`, `"gpu-small"`) |
| `billingMethod` | string | `"credits"` or `"lightning"` |
| `prepaidSats` | number | Prepaid satoshis (Lightning only) |
| `initialCreditsCents` | number | Initial credits in cents (Credits only) |
| `label` | string | Human-readable label |

**Returns:** A `Sandbox` instance. For Lightning billing, the sandbox's `pendingInvoice` is populated with the initial BOLT11 invoice to pay.

**Example:**

```typescript
const sandbox = await client.createSandbox({ tier: "small" });

const lightningSandbox = await client.createSandbox({
  tier: "nano",
  billingMethod: "lightning",
  prepaidSats: 5000,
});
console.log(lightningSandbox.pendingInvoice?.bolt11);
```

---

#### getSandbox()

Get an existing sandbox by ID.

```typescript
const sandbox: Sandbox = await client.getSandbox(sandboxId: string);
```

Automatically calls `refreshStatus()` to load current state.

---

### Sandbox

Represents a sandbox instance. Provides methods for command execution, file operations, and shell access.

#### Properties

| Property | Type | Description |
|----------|------|-------------|
| `sandbox.id` | string | Unique sandbox identifier |
| `sandbox.status` | string | Current lifecycle state |
| `sandbox.pendingInvoice` | PendingInvoice \| null | Active Lightning invoice |

---

#### waitUntilRunning()

Block until the sandbox reaches "running" state.

```typescript
await sandbox.waitUntilRunning({
  timeoutMs?: number;      // default: 120000
  pollIntervalMs?: number; // default: 2000
});
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `timeoutMs` | 120000 | Maximum time to wait (ms) |
| `pollIntervalMs` | 2000 | Interval between status checks (ms) |

**Throws:** `SandboxNotRunningError` if timeout expires or sandbox enters `failed`/`terminated` state.

---

#### refreshStatus()

Fetch the latest sandbox status from the API.

```typescript
const status: SandboxStatus = await sandbox.refreshStatus();
```

Updates the sandbox's internal state and returns the full `SandboxStatus` object. Also triggers event callbacks if billing warnings are present.

---

#### pause()

Pause a running sandbox. Stops compute and billing.

```typescript
await sandbox.pause();
```

---

#### resume()

Resume a paused sandbox.

```typescript
await sandbox.resume();
```

---

#### terminate()

Permanently destroy a sandbox.

```typescript
const result = await sandbox.terminate({
  lightningAddress?: string;
});
```

| Parameter | Description |
|-----------|-------------|
| `lightningAddress` | Lightning address for refund of unused balance |

---

#### exec()

Start asynchronous command execution. Returns immediately with an execution handle.

```typescript
const execution: Execution = await sandbox.exec(
  command: string,
  opts?: { workingDir?: string; timeoutMs?: number }
);
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `command` | — | Shell command to execute (run via `/bin/bash -lc`) |
| `workingDir` | `"."` | Working directory (relative to `/home/sandbox`) |
| `timeoutMs` | 30000 | Execution timeout in milliseconds |

**Returns:** `Execution` object with `executionId` and `status: "running"`.

---

#### execSync()

Execute a command and poll until completion. Convenience wrapper around `exec()` + `execResult()`.

```typescript
const result: ExecResult = await sandbox.execSync(
  command: string,
  opts?: {
    workingDir?: string;
    timeoutMs?: number;
    pollIntervalMs?: number;  // default: 500
  }
);
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `command` | — | Shell command to execute |
| `workingDir` | `"."` | Working directory |
| `timeoutMs` | 30000 | Execution timeout |
| `pollIntervalMs` | 500 | Interval between result polls (ms) |

**Returns:** `ExecResult` with full output, exit code, and status.

**Example:**

```typescript
const result = await sandbox.execSync("pip install requests && python app.py");
console.log(result.stdout);
console.log(`Exit code: ${result.exitCode}`);
```

---

#### execResult()

Poll for execution output. Returns new output chunks since last poll.

```typescript
const result: ExecResult = await sandbox.execResult(executionId: string);
```

Call repeatedly until `result.status` is `"completed"`, `"failed"`, or `"cancelled"`.

---

#### execCancel()

Cancel a running execution.

```typescript
await sandbox.execCancel(executionId: string);
```

---

#### writeFile()

Write content to a file in the sandbox.

```typescript
const result = await sandbox.writeFile(
  path: string,
  content: string,
  opts?: { encoding?: string; createDirs?: boolean }
);
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `path` | — | File path (relative to `/home/sandbox` or absolute) |
| `content` | — | File content (plain text or base64-encoded) |
| `encoding` | `"utf8"` | `"utf8"` for text, `"base64"` for binary |
| `createDirs` | `true` | Create parent directories if missing |

**Example:**

```typescript
await sandbox.writeFile("app.py", "print('hello')");

import { readFileSync } from "fs";
const b64 = readFileSync("image.png").toString("base64");
await sandbox.writeFile("image.png", b64, { encoding: "base64" });
```

---

#### readFile()

Read a file from the sandbox.

```typescript
const content: string = await sandbox.readFile(
  path: string,
  opts?: { encoding?: string; maxBytes?: number }
);
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `path` | — | File path to read |
| `encoding` | `"utf8"` | `"utf8"` returns text, `"base64"` returns base64-encoded content |
| `maxBytes` | — | Maximum bytes to read (truncates if exceeded) |

**Returns:** File content as a string. For `base64` encoding, returns base64-encoded string.

---

#### listFiles()

List files in a sandbox directory.

```typescript
const entries: FileEntry[] = await sandbox.listFiles(
  path?: string,
  opts?: { recursive?: boolean; maxDepth?: number }
);
```

| Parameter | Default | Description |
|-----------|---------|-------------|
| `path` | `"."` | Directory path to list |
| `recursive` | `false` | Include subdirectories |
| `maxDepth` | — | Maximum depth for recursive listing |

**Returns:** List of `FileEntry` objects.

---

#### shell()

Create an interactive WebSocket shell session.

```typescript
const session: ShellSession = sandbox.shell();
```

**Returns:** A `ShellSession` object. Call `connect()` before use.

---

#### on() / off()

Register/unregister event listeners for billing events.

```typescript
sandbox.on(event: LightningEvent, callback: (data: unknown) => void): void
sandbox.off(event: LightningEvent, callback: (data: unknown) => void): void
```

**Events:**

| Event | Fired When | Callback Data |
|-------|-----------|---------------|
| `"pending_invoice"` | New invoice needs payment | `PendingInvoice` object |
| `"low_balance"` | Balance running low | Warning data |
| `"out_of_balance"` | Balance depleted, sandbox will pause | Warning data |

**Example:**

```typescript
sandbox.on("pending_invoice", (invoice) => {
  const inv = invoice as PendingInvoice;
  console.log(`Pay this invoice: ${inv.bolt11}`);
  console.log(`Amount: ${inv.amountMsats} msats`);
});

await sandbox.refreshStatus();
```

---

### ShellSession

WebSocket-based interactive terminal session.

#### connect()

Establish the WebSocket connection.

```typescript
await session.connect();
```

#### close()

Close the WebSocket connection.

```typescript
session.close();
```

#### send()

Send raw text to the shell.

```typescript
session.send(text: string);
```

#### sendLine()

Send text followed by a newline character.

```typescript
session.sendLine(text: string);
```

#### resize()

Resize the remote terminal.

```typescript
session.resize(cols: number, rows: number);
```

#### recv()

Receive the next frame from the shell. Blocks until a frame is available or timeout.

```typescript
const frame: ShellFrame = await session.recv(timeoutMs?: number);
```

**Returns:** A frame object with `type` and `data` fields.

**Frame types:**

| Type | Description |
|------|-------------|
| `"stdout"` | Standard output data |
| `"stderr"` | Standard error data |
| `"billing"` | Billing status update |
| `"low_balance"` | Low balance warning |
| `"deposit_required"` | Payment needed to continue |
| `"out_of_balance"` | Session will terminate |
| `"error"` | Error message |

#### on() / off()

Register/unregister listeners for specific frame types.

```typescript
session.on(event: ShellFrameType, callback: (frame: ShellFrame) => void): void
session.off(event: ShellFrameType, callback: (frame: ShellFrame) => void): void
session.onFrame(callback: (frame: ShellFrame) => void): void  // all frames
```

---

### Models

#### Tier

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Tier identifier (e.g., `"nano"`, `"micro"`) |
| `msatsPerSecond` | number | Rate in millisatoshis per second |
| `satsPerSecond` | number | Rate in satoshis per second |
| `usdCentsPerSecond` | number | Rate in USD cents per second |
| `costPerMinuteSats` | number | Cost per minute in sats |
| `costPerHourSats` | number | Cost per hour in sats |
| `costPerDaySats` | number | Cost per day in sats |
| `costPerHourUsd` | number | Cost per hour in USD |

#### SandboxStatus

| Field | Type | Description |
|-------|------|-------------|
| `sandboxId` | string | Unique identifier |
| `status` | string | Lifecycle state |
| `tier` | string | Compute tier |
| `runtime` | string | Runtime environment |
| `billingMethod` | string | `"credits"` or `"lightning"` |
| `template` | string | Base template |
| `consumedMsats` | number | Total consumed millisatoshis |
| `msatsPerSecond` | number \| null | Current billing rate |
| `satsPerSecond` | number \| null | Current rate in sats |
| `prepaidBalanceMsats` | number \| null | Remaining prepaid (Lightning) |
| `secondsRemaining` | number \| null | Estimated seconds of compute left |
| `warningLevel` | string \| null | `"low_balance"` or `"out_of_balance"` |
| `nextPollSecs` | number \| null | Recommended poll interval |
| `pendingInvoice` | PendingInvoice \| null | Invoice awaiting payment |
| `sandboxToken` | string \| null | Sandbox auth token (Lightning) |
| `raw` | object | Full raw API response |

#### Execution

| Field | Type | Description |
|-------|------|-------------|
| `executionId` | string | Unique execution identifier |
| `status` | string | `"running"`, `"completed"`, `"failed"`, `"cancelled"` |
| `sandboxId` | string | Parent sandbox ID |
| `command` | string | The submitted command |

#### ExecResult

| Field | Type | Description |
|-------|------|-------------|
| `executionId` | string | Execution identifier |
| `status` | string | Final status |
| `output` | array | Output chunks: `[{stream: "stdout"|"stderr", chunk: "..."}]` |
| `exitCode` | number \| null | Process exit code (null if still running) |
| `error` | string \| null | Error message (if failed) |
| `pendingInvoice` | PendingInvoice \| null | Invoice if payment needed |

**Convenience properties:**

```typescript
result.stdout  // All stdout chunks joined
result.stderr  // All stderr chunks joined
```

#### FileEntry

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | File or directory name |
| `size` | number | Size in bytes |
| `modTs` | number | Modification timestamp (Unix seconds) |
| `isDir` | boolean | Whether entry is a directory |

#### PendingInvoice

| Field | Type | Description |
|-------|------|-------------|
| `bolt11` | string | BOLT11 payment request string |
| `paymentHash` | string | Payment hash for verification |
| `amountMsats` | number | Invoice amount in millisatoshis |
| `expiresAt` | string \| null | Expiration time (ISO 8601) |

---

### Errors

All SDK errors inherit from `SocktError`.

#### Error Hierarchy

```
SocktError (base)
├── AuthenticationError      (HTTP 401/403)
├── NoCapacityError          (HTTP 503 with "no_capacity")
├── SandboxNotRunningError   (sandbox not in running state)
├── TopUpFailedError         (HTTP 402)
├── HostUnreachableError     (HTTP 502/503)
├── RateLimitedError         (HTTP 429)
└── APIError                 (other HTTP 4xx/5xx)
```

#### Error Properties

| Property | Type | Description |
|----------|------|-------------|
| `message` | string | Human-readable error description |
| `slug` | string | Machine-readable error code |
| `statusCode` | number | HTTP status code |

#### Error Mapping

| HTTP Status | Slug | Error Class | When |
|-------------|------|-------------|------|
| 401, 403 | — | `AuthenticationError` | Invalid or missing credentials |
| 402 | — | `TopUpFailedError` | Insufficient credits/balance |
| 429 | — | `RateLimitedError` | Too many requests (300 req/min default) |
| 502 | — | `HostUnreachableError` | Runtime pod connection error |
| 503 | `no_capacity` | `NoCapacityError` | No pods available for requested tier |
| 503 | other | `HostUnreachableError` | Pod temporarily unreachable |
| Other 4xx/5xx | — | `APIError` | Generic API error |

#### Error Handling Example

```typescript
import {
  ComputeClient,
  AuthenticationError,
  NoCapacityError,
  RateLimitedError,
  SocktError,
} from "@sockt/client";

try {
  const client = new ComputeClient({ apiKey: "sockt_live_..." });
  const sandbox = await client.createSandbox({ tier: "gpu-small" });
} catch (e) {
  if (e instanceof AuthenticationError) {
    console.error("Invalid API key");
  } else if (e instanceof NoCapacityError) {
    console.error("No GPU pods available, try again later");
  } else if (e instanceof RateLimitedError) {
    console.error("Too many requests, slow down");
  } else if (e instanceof SocktError) {
    console.error(`API error (${e.statusCode}): ${e.message}`);
  }
}
```

---

## Configuration

### Default Constants

| Constant | Value | Description |
|----------|-------|-------------|
| Base URL | `https://api.sockt.dev` | API endpoint |
| Request timeout | 120,000ms | HTTP timeout |
| Poll interval | 500ms | `execSync` poll interval |
| Wait poll interval | 2,000ms | `waitUntilRunning` poll interval |
| Wait timeout | 120,000ms | `waitUntilRunning` timeout |
| Pod starting backoff | 2,000ms | Retry delay on 503 pod_starting |
| Pod starting max retries | 3 | Max retries on 503 pod_starting |

### Auto-Retry Behavior

The HTTP client automatically retries when receiving HTTP 503 with a "pod_starting" indication:
- Up to 3 retry attempts
- 2-second backoff between retries
- Applies to all API calls transparently

---

## Examples

### Full Credits Workflow

```typescript
import { ComputeClient } from "@sockt/client";

const client = new ComputeClient({ apiKey: "sockt_live_..." });

const sandbox = await client.createSandbox({ tier: "small" });
await sandbox.waitUntilRunning();

const version = await sandbox.execSync("python --version");
console.log(version.stdout);

await sandbox.writeFile("hello.py", 'print("Hello from Sockt!")');

const result = await sandbox.execSync("python hello.py");
console.log(result.stdout);

const entries = await sandbox.listFiles();
for (const entry of entries) {
  console.log(`${entry.isDir ? "d" : "-"} ${entry.size} ${entry.name}`);
}

await sandbox.terminate();
```

### Full Lightning Workflow

```typescript
import { ComputeClient, PendingInvoice } from "@sockt/client";

const client = new ComputeClient();

const sandbox = await client.createSandbox({
  tier: "nano",
  billingMethod: "lightning",
  prepaidSats: 3000,
});

console.log(`Pay this invoice to start: ${sandbox.pendingInvoice?.bolt11}`);
console.log(`Amount: ${sandbox.pendingInvoice?.amountMsats} msats`);

sandbox.on("pending_invoice", (invoice) => {
  const inv = invoice as PendingInvoice;
  console.log(`\nNew invoice! Pay to continue: ${inv.bolt11}`);
});

await sandbox.waitUntilRunning({ timeoutMs: 300000 });

const result = await sandbox.execSync("echo 'Paid with Lightning!'");
console.log(result.stdout);

await sandbox.terminate({ lightningAddress: "user@getalby.com" });
```

### Running Multiple Commands

```typescript
const commands = [
  "apt-get update -y",
  "apt-get install -y curl jq",
  "curl -s https://api.github.com/repos/python/cpython | jq .stargazers_count",
];

for (const cmd of commands) {
  const result = await sandbox.execSync(cmd, { timeoutMs: 60000 });
  if (result.exitCode !== 0) {
    console.error(`Command failed: ${result.stderr}`);
    break;
  }
  console.log(result.stdout);
}
```

### File Upload and Download

```typescript
import { readFileSync } from "fs";

await sandbox.writeFile("main.py", readFileSync("main.py", "utf8"));
await sandbox.writeFile("requirements.txt", readFileSync("requirements.txt", "utf8"));
await sandbox.writeFile("config.json", JSON.stringify({ debug: true, port: 8080 }));

const output = await sandbox.readFile("results/output.json");
console.log(output);
```

### Binary File Operations (Base64)

```typescript
import { readFileSync, writeFileSync } from "fs";

const encoded = readFileSync("model.bin").toString("base64");
await sandbox.writeFile("model.bin", encoded, { encoding: "base64" });

const b64 = await sandbox.readFile("output.png", { encoding: "base64" });
writeFileSync("output.png", Buffer.from(b64, "base64"));
```

### Interactive Shell Session

```typescript
const session = sandbox.shell();
await session.connect();

session.sendLine("cd /tmp && mkdir myproject");
const frame1 = await session.recv(5000);
console.log(frame1.data);

session.sendLine("echo $PWD");
const frame2 = await session.recv(5000);
console.log(frame2.data);

session.resize(120, 40);

session.sendLine("for i in 1 2 3; do echo $i; sleep 1; done");
for (let i = 0; i < 3; i++) {
  const frame = await session.recv(5000);
  process.stdout.write(frame.data || "");
}

session.close();
```

### Handling Lightning Payment Events

```typescript
import { ComputeClient, PendingInvoice } from "@sockt/client";

const client = new ComputeClient();
const sandbox = await client.createSandbox({
  tier: "nano",
  billingMethod: "lightning",
  prepaidSats: 1000,
});

sandbox.on("pending_invoice", (invoice) => {
  const inv = invoice as PendingInvoice;
  console.log(`Invoice: ${inv.bolt11}`);
  console.log(`   Amount: ${inv.amountMsats} msats`);
  console.log(`   Expires: ${inv.expiresAt}`);
});

sandbox.on("low_balance", () => {
  console.log("Balance running low!");
});

sandbox.on("out_of_balance", () => {
  console.log("Out of balance — sandbox will pause");
});

await sandbox.waitUntilRunning();
await sandbox.execSync("long-running-job");
```

### Error Handling Patterns

```typescript
import {
  ComputeClient,
  NoCapacityError,
  SandboxNotRunningError,
} from "@sockt/client";

const client = new ComputeClient({ apiKey: "sockt_live_..." });

let sandbox;
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    sandbox = await client.createSandbox({ tier: "gpu-small" });
    break;
  } catch (e) {
    if (e instanceof NoCapacityError && attempt < 2) {
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    throw e;
  }
}

try {
  await sandbox!.waitUntilRunning({ timeoutMs: 180000 });
} catch (e) {
  if (e instanceof SandboxNotRunningError) {
    console.error(`Sandbox failed to start: ${e.message}`);
    await sandbox!.terminate();
  }
  throw e;
}

const result = await sandbox!.execSync("might-fail-command");
if (result.exitCode !== 0) {
  console.error(`Command failed with exit code ${result.exitCode}`);
  console.error(`stderr: ${result.stderr}`);
}
```

### Cleanup Pattern

```typescript
import { ComputeClient } from "@sockt/client";

async function runInSandbox(
  apiKey: string,
  command: string,
  tier = "nano"
): Promise<string> {
  const client = new ComputeClient({ apiKey });
  const sandbox = await client.createSandbox({ tier });
  try {
    await sandbox.waitUntilRunning();
    const result = await sandbox.execSync(command);
    return result.stdout;
  } finally {
    await sandbox.terminate();
  }
}
```

---

## REST API Endpoints

The SDK wraps these control-plane REST endpoints at `https://api.sockt.dev`:

| Method | Path | SDK Method | Description |
|--------|------|------------|-------------|
| GET | `/v1/sandboxes/tiers` | `listTiers()` | List pricing tiers |
| POST | `/v1/sandboxes` | `createSandbox()` | Create a sandbox |
| GET | `/v1/sandboxes/{id}` | `refreshStatus()` | Get sandbox status |
| POST | `/v1/sandboxes/{id}/exec` | `exec()` | Start command execution |
| GET | `/v1/executions/{id}` | `execResult()` | Poll execution output |
| DELETE | `/v1/executions/{id}` | `execCancel()` | Cancel execution |
| POST | `/v1/sandboxes/{id}/files/write` | `writeFile()` | Write file |
| POST | `/v1/sandboxes/{id}/files/read` | `readFile()` | Read file |
| GET | `/v1/sandboxes/{id}/files` | `listFiles()` | List directory |
| POST | `/v1/sandboxes/{id}/pause` | `pause()` | Pause sandbox |
| POST | `/v1/sandboxes/{id}/resume` | `resume()` | Resume sandbox |
| DELETE | `/v1/sandboxes/{id}` | `terminate()` | Terminate sandbox |
| GET | `/v1/sandboxes/{id}/shell-url` | `shell()` (internal) | Get WebSocket URL |

**Authentication header:** `Authorization: Bearer <token>`

For sandbox token auth, the token is also sent as a query parameter: `?sandbox_token=sbx_...`

---

## Troubleshooting

### Pod Starting (503 Retries)

**Symptom:** Requests fail with HTTP 503 and a "pod_starting" error.

**Cause:** The sandbox's compute pod is still booting (typically 30-90 seconds after creation).

**Solution:** The SDK automatically retries up to 3 times with 2-second backoff. If you still get this error, call `waitUntilRunning()` before making requests, or increase your timeout.

### Sandbox Terminated Unexpectedly

**Symptom:** Sandbox status shows "terminated" or "paused" unexpectedly.

**Cause:** Balance depleted (credits exhausted or Lightning prepaid ran out).

**Solution:**
- **Credits:** Top up your account balance and create a new sandbox
- **Lightning:** Pay the `pendingInvoice` from the status response, then call `resume()`
- Register event handlers (`on("low_balance", ...)`) for proactive notifications

### Timeout Waiting for Running

**Symptom:** `waitUntilRunning()` throws `SandboxNotRunningError` with timeout.

**Cause:** Pod provisioning took longer than the timeout period.

**Solution:**
- Increase the timeout: `waitUntilRunning({ timeoutMs: 300000 })` (5 minutes)
- For Lightning: ensure the invoice has been paid before waiting
- Check if the tier has available capacity (`listTiers()`)

### WebSocket Connection Issues

**Symptom:** Shell session fails to connect or disconnects immediately.

**Cause:** Sandbox not in "running" state, invalid token, or network issues.

**Solution:**
- Verify sandbox status is "running" with `refreshStatus()`
- Ensure your token (API key or sandbox token) is valid
- Check that WebSocket connections are not blocked by your network/firewall
- For Lightning: ensure balance is not depleted

### Authentication Failures (401/403)

**Symptom:** `AuthenticationError` on API calls.

**Cause:** Invalid, expired, or revoked token; or token doesn't own the sandbox.

**Solution:**
- Verify the token format: API keys start with `sockt_live_`, sandbox tokens with `sbx_`
- API keys can access all sandboxes owned by the account
- Sandbox tokens can only access their specific sandbox
- Check constructor priority: parameter > env var

### Rate Limiting (429)

**Symptom:** `RateLimitedError` thrown.

**Cause:** Exceeded 300 requests per minute.

**Solution:**
- Reduce polling frequency (increase `pollIntervalMs` in `execSync`)
- Use `nextPollSecs` from `SandboxStatus` to pace status checks
- For Lightning: the API suggests optimal polling intervals

### Execution Concurrency Limit

**Symptom:** HTTP 429 with "too_many_executions" when calling `exec()`.

**Cause:** More than 10 concurrent executions per credential.

**Solution:**
- Wait for existing executions to complete before starting new ones
- Use `execCancel()` to clean up abandoned executions
- Design workflows to run commands sequentially rather than in parallel
