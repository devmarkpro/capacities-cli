# objects Specification

## Purpose

Lets agents and users search objects in the active Capacities space and list object summaries by structure, tag, collection, or creation/update time range using cursor pagination or streaming NDJSON output.

## Requirements

### Requirement: Search objects
`capacities objects search` SHALL send a `POST /objects/search` request and return the matching object summaries as `{ results }` where each item has `id`, `structureId`, and `title`.
It SHALL be a `read`, idempotent command and SHALL NOT accept `--cursor` or `--all`.

#### Scenario: Search with positional query
- **WHEN** `capacities objects search "project alpha" --json` runs with a valid token
- **THEN** the CLI sends `POST /objects/search` with body `{"query":"project alpha"}`
- **AND** stdout is a single JSON object containing `results` with each matching object's `id`, `structureId`, and `title`

#### Scenario: Search with structure filters and limit
- **WHEN** `capacities objects search "roadmap" --structure-id RootPage --limit 10` runs
- **THEN** the CLI sends `POST /objects/search` with body `{"query":"roadmap","structureIds":["RootPage"],"limit":10}`
- **AND** exit code is 0

#### Scenario: Search with raw JSON body via --data
- **WHEN** `capacities objects search --data '{"query":"roadmap","limit":5}'` runs
- **THEN** the CLI sends `POST /objects/search` with body `{"query":"roadmap","limit":5}`
- **AND** exit code is 0

#### Scenario: Search rejects conflicting convenience flags and --data
- **WHEN** `capacities objects search "alpha" --data '{"query":"beta"}'` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error`, exit code 2, and a message naming `query`

#### Scenario: Search rejects invalid limit or empty query locally
- **WHEN** `capacities objects search "alpha" --limit 51` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Search rejects pagination flags
- **WHEN** `capacities objects search "alpha" --all` or `capacities objects search "alpha" --cursor 00000000-0000-4000-8000-000000000001` runs
- **THEN** no API request is sent
- **AND** the command fails with `usage_error` and exit code 2

#### Scenario: Search pretty output
- **WHEN** `capacities objects search "project" --pretty` runs
- **THEN** stdout displays a readable table of matching objects with their ID, structure ID, and title (or a "No objects found." message when empty) without ANSI escape codes when piped

### Requirement: List objects by structure
`capacities objects structure <structureId>` SHALL send a `GET /objects/structure` request with query parameter `id=<structureId>` and return a paginated list result `{ items, nextCursor }`.
It SHALL accept a UUID or built-in Capacities structure ID (such as `RootPage`), harden `<structureId>` against unsafe characters, and be a `read`, idempotent command.

#### Scenario: First page by built-in structure ID
- **WHEN** `capacities objects structure RootPage --json` runs with a valid token
- **THEN** the CLI sends `GET /objects/structure?id=RootPage&pageSize=100`
- **AND** stdout is a JSON object with `items` mapped from API `results` and `nextCursor` set to the next cursor UUID when `hasMore` is `true` or `null` when `hasMore` is `false`

#### Scenario: Resume with cursor and custom page size
- **WHEN** `capacities objects structure RootPage --cursor <uuid> --page-size 25` runs
- **THEN** the CLI sends `GET /objects/structure?id=RootPage&cursor=<uuid>&pageSize=25`
- **AND** stdout is `{ items, nextCursor }` for that page

#### Scenario: Reject invalid or unsafe structure ID locally
- **WHEN** `capacities objects structure ../RootPage` or `capacities objects structure not-a-structure` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

### Requirement: List objects by tag
`capacities objects tag <tagId>` SHALL send a `GET /objects/tag` request with query parameter `id=<tagId>` and return a paginated list result `{ items, nextCursor }`.
It SHALL require `<tagId>` to be a hardened UUID and SHALL be a `read`, idempotent command.

#### Scenario: List objects with a tag
- **WHEN** `capacities objects tag <tagUuid> --json` runs with a valid token
- **THEN** the CLI sends `GET /objects/tag?id=<tagUuid>&pageSize=100`
- **AND** stdout is a JSON object `{ items, nextCursor }`

#### Scenario: Reject non-UUID or unsafe tag ID locally
- **WHEN** `capacities objects tag not-a-uuid` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

### Requirement: List objects by collection
`capacities objects collection <collectionId>` SHALL send a `GET /objects/collection` request with query parameter `id=<collectionId>` and return a paginated list result `{ items, nextCursor }`.
It SHALL require `<collectionId>` to be a hardened UUID and SHALL be a `read`, idempotent command.

#### Scenario: List objects in a collection
- **WHEN** `capacities objects collection <collectionUuid> --json` runs with a valid token
- **THEN** the CLI sends `GET /objects/collection?id=<collectionUuid>&pageSize=100`
- **AND** stdout is a JSON object `{ items, nextCursor }`

#### Scenario: Reject non-UUID or unsafe collection ID locally
- **WHEN** `capacities objects collection ../bad` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

### Requirement: List objects by time range
`capacities objects time` SHALL send a `GET /objects/time` request and return `{ items, nextCursor }`.
It SHALL require `--mode <createdAt|lastUpdated>` and at least one ISO 8601 datetime with timezone offset (`--from` or `--to`) with `from <= to`, accept optional repeated `--structure-id <id>` (1..25 items), serialize `mode`, `range[from]`, `range[to]`, and repeated `structureId`, and be `read` and idempotent.

#### Scenario: List objects by time range with structure filter
- **WHEN** `capacities objects time --mode createdAt --from 2026-01-01T00:00:00.000Z --to 2026-02-01T00:00:00.000Z --structure-id RootPage` runs
- **THEN** the CLI sends `GET /objects/time` with `mode=createdAt`, `range[from]=2026-01-01T00:00:00.000Z`, `range[to]=2026-02-01T00:00:00.000Z`, `structureId=RootPage`, and `pageSize=100`
- **AND** stdout is a JSON object `{ items, nextCursor }`

#### Scenario: Reject missing range bounds locally
- **WHEN** `capacities objects time --mode createdAt` runs without `--from` or `--to`
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Reject inverted range or invalid timestamp locally
- **WHEN** `capacities objects time --mode lastUpdated --from 2026-03-01T00:00:00.000Z --to 2026-02-01T00:00:00.000Z` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Reject invalid mode locally
- **WHEN** `capacities objects time --mode invalid --from 2026-01-01T00:00:00.000Z` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input`, exit code 2, and lists the allowed values `createdAt` and `lastUpdated`

### Requirement: Paginated listing options and streaming
Every paginated `objects` command (`structure`, `tag`, `collection`, `time`) SHALL accept `--cursor <uuid>`, `--page-size <1..100>` (default 100), and `--all`.
With `--all`, it SHALL follow `nextCursor` while `hasMore` is `true` and emit one JSON item per line as NDJSON.
With `--pretty`, it SHALL render a readable table and indicate when `nextCursor` is present.

#### Scenario: Stream all pages as NDJSON
- **WHEN** `capacities objects structure RootPage --all` runs against a multi-page dataset
- **THEN** stdout contains one JSON object per line for every item across all pages in page order
- **AND** exit code is 0

#### Scenario: Stream all pages with field selection
- **WHEN** `capacities objects structure RootPage --all --fields id,title` runs
- **THEN** each NDJSON line on stdout contains only `id` and `title`

#### Scenario: Reject invalid page-size or cursor locally
- **WHEN** `capacities objects structure RootPage --page-size 101` or `capacities objects structure RootPage --cursor not-a-uuid` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Mid-stream HTTP 429 during --all preserves emitted items and reports resume cursor
- **WHEN** `capacities objects structure RootPage --all` receives page 1 with `nextCursor` `<c1>` and then HTTP 429 on page 2 with `RateLimit: limit=30, remaining=0, reset=17`
- **THEN** page 1 items remain written as NDJSON on stdout
- **AND** the CLI does not retry page 2
- **AND** the command exits with code 5 and writes a `rate_limited` error to stderr with `retryable: true`, `details.retryAfterSeconds: 17`, and `details.nextCursor: "<c1>"`
