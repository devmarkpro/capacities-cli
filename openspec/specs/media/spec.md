# media Specification

## Purpose
Lets callers upload local files to Capacities via the four-endpoint multipart media upload workflow (initialize, chunked binary part uploads, complete, and abort) with local file validation, offline dry-run previews, automatic abort on non-retryable failures, and explicit resume on retryable mid-upload failures.

## Requirements

### Requirement: Upload a local file via multipart media upload
`capacities media upload <file>` SHALL be a `write`, non-idempotent command that initializes an upload (`POST /object/media/upload`), uploads lazy binary chunks (`PUT /object/media/upload/part`, `application/octet-stream`) using server-returned `partSize` and `partCount`, and completes the upload (`POST /object/media/upload/complete`), returning `"changed": true` with the created object.
It SHALL infer `fileType` when omitted and accept metadata flags and `--data`.

#### Scenario: Single-part media upload succeeds
- **WHEN** `capacities media upload ./diagram.png --title "Architecture diagram"` runs with a valid token and the API returns `partSize` greater than or equal to the file size (`partCount: 1`)
- **THEN** the CLI sends `POST /object/media/upload` with `fileName: "diagram.png"`, the actual byte `fileSize`, `fileType: "image/png"`, and `title: "Architecture diagram"`
- **AND** sends exactly one `PUT /object/media/upload/part?id=<id>&partNumber=1` with `Content-Type: application/octet-stream`, community `User-Agent`, `X-Capacities-Api-Version`, and the exact file bytes
- **AND** sends `POST /object/media/upload/complete` with `{"id":"<id>"}`
- **AND** writes `"changed": true` along with the created object fields to standard output with exit code 0

#### Scenario: Multi-part media upload follows server-provided partSize and partCount
- **WHEN** `capacities media upload ./report.pdf` runs with a valid token for a file larger than the server-returned `partSize` (for example a 25-byte file with `partSize: 10` and `partCount: 3`)
- **THEN** the CLI sends `PUT /object/media/upload/part` sequentially for `partNumber=1` (10 bytes), `partNumber=2` (10 bytes), and `partNumber=3` (5 bytes) with `Content-Type: application/octet-stream`
- **AND** the concatenation of uploaded part payloads equals the exact local file bytes
- **AND** the CLI sends `POST /object/media/upload/complete` with `{"id":"<id>"}` and returns `"changed": true` with the created object

#### Scenario: Optional metadata via flags and --data
- **WHEN** `capacities media upload ./clip.bin --file-type application/pdf --file-name custom.pdf --collection f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01` or `capacities media upload ./clip.bin --data '{"title":"Clip","collections":["f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01"]}'` runs with a valid token
- **THEN** the CLI sends those validated metadata fields in `POST /object/media/upload` alongside the measured `fileSize` of `./clip.bin`
- **AND** omits `fileType` when neither `--file-type` nor `--data` sets it and the file extension has no known MIME mapping

#### Scenario: Pretty output and field selection on upload result
- **WHEN** `capacities media upload ./diagram.png --pretty` or `capacities media upload ./diagram.png --fields changed,id,structureId` runs with a valid token
- **THEN** `--pretty` renders a readable object summary without ANSI escape sequences when piped
- **AND** `--fields` projects only the requested fields and rejects unknown field paths with `usage_error` (exit code 2) before any API request is sent

### Requirement: Local file, metadata, and conflict validation before any upload request
Before sending any API request, `capacities media upload <file>` SHALL validate that `<file>` exists, is a regular readable file (not `-`, a directory, or a non-regular special file), and has a positive byte size, and SHALL validate all metadata, identifier, and conflict rules locally.
Failures SHALL leave standard output empty and fail with exit code 2 without sending any API request.

#### Scenario: Missing, directory, empty, or stdin file path fails locally
- **WHEN** `capacities media upload /nonexistent/file.png`, `capacities media upload ./some-directory`, `capacities media upload ./empty.bin` (0 bytes), or `capacities media upload -` runs
- **THEN** no API request is sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Conflicting flags, fileSize or CLI-only resume keys in --data, or unsafe identifiers rejected locally
- **WHEN** `capacities media upload ./diagram.png --title A --data '{"title":"B"}'`, `capacities media upload ./diagram.png --data '{"fileSize":123}'`, `capacities media upload ./diagram.png --data '{"resume":"9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05"}'`, `capacities media upload ./diagram.png --data '{"partSize":10}'`, `capacities media upload ./diagram.png --data '{"startPart":1}'`, or `capacities media upload ./diagram.png --collection ../bad` runs
- **THEN** no API request is sent
- **AND** flag/`--data` conflicts and forbidden `--data` keys (`fileSize`, `resume`, `partSize`, `startPart`) fail with `usage_error` (exit code 2) naming the field
- **AND** unsafe or non-UUID collection IDs fail with `invalid_input` (exit code 2)

#### Scenario: Invalid init or part response fails closed without out-of-bounds slicing
- **WHEN** `POST /object/media/upload` returns a payload that fails `initMediaUploadResponseSchema`, whose `fileSize` differs from the local file size, or whose `partSize` and `partCount` cannot cover the file size (`partCount !== Math.ceil(fileSize / partSize)`), OR when `PUT /object/media/upload/part` returns a malformed payload or mismatched `{ number, size }`
- **THEN** the CLI fails with `api_error` (exit code 1) without uploading out-of-bounds slices or completing a corrupt upload
- **AND** on a fresh upload where a valid UUID `id` was returned by init, the CLI attempts to abort the pending upload before failing

### Requirement: Automatic abort on non-retryable fresh-upload failures
On a fresh upload, if a non-retryable failure occurs after `POST /object/media/upload` succeeds and before completion succeeds, `capacities media upload` SHALL call `POST /object/media/upload/abort` with `{"id":"<uploadId>"}` and fail with the original error code and exit code.
When running with `--resume`, non-retryable API failures SHALL NOT automatically abort the existing pending session.

#### Scenario: Non-retryable part upload error triggers clean abort
- **WHEN** `POST /object/media/upload` succeeds with `<uploadId>`, and `PUT /object/media/upload/part` fails on part 2 with HTTP 400 (`cap_invalid_input`)
- **THEN** the CLI sends `POST /object/media/upload/abort` with `{"id":"<uploadId>"}`
- **AND** does not send `POST /object/media/upload/complete`
- **AND** exits with the original error (`invalid_input`, exit code 2) with `details.uploadId` set to `<uploadId>` and `details.aborted` set to `true`

#### Scenario: Cleanup abort failure warns and preserves original error
- **WHEN** a non-retryable mid-upload failure occurs after init and the automatic `POST /object/media/upload/abort` request also fails
- **THEN** the CLI writes a `media_upload_abort_failed` warning to standard error
- **AND** fails with the original error code and exit code, setting `details.uploadId` to `<uploadId>`, `details.aborted` to `false`, and including `capacities media abort <uploadId>` in `nextSteps`

### Requirement: Resumable recovery on retryable mid-upload failures
`capacities media upload` SHALL NOT automatically retry HTTP 429 or other failed requests.
On a retryable mid-upload failure (`rate_limited`, `timeout`, `network_error`, or `server_error`) after init succeeds, the CLI SHALL leave the pending upload active without aborting, exit with its semantic exit code (`5`, `7`, or `8`), report resume coordinates in `error.details`, and include resume and `media abort` commands in `nextSteps`.

#### Scenario: HTTP 429 mid-upload leaves session resumable without retrying or aborting
- **WHEN** `capacities media upload ./large.bin` uploads part 1 successfully and receives HTTP 429 with header `RateLimit: limit=120, remaining=0, reset=37` on part 2 of 3
- **THEN** the CLI does not retry part 2 and does not send `POST /object/media/upload/abort`
- **AND** exits with code 5 (`rate_limited`, `retryable: true`) with empty standard output
- **AND** standard error JSON contains `details.uploadId`, `details.nextPartNumber: 2`, `details.partSize`, `details.partCount: 3`, `details.expiresAt`, `details.retryAfterSeconds: 37`, and `details.argv`
- **AND** `error.nextSteps` includes the resume command (`capacities media upload ... --resume <uploadId> --part-size <partSize> --start-part 2`) and `capacities media abort <uploadId>`

#### Scenario: Retryable 5xx or timeout mid-upload leaves session resumable
- **WHEN** `PUT /object/media/upload/part` fails on part 2 with HTTP 503 (`server_error`) or a request timeout (`timeout`)
- **THEN** the CLI does not send `POST /object/media/upload/abort`
- **AND** exits with code 8 (`server_error`) or code 7 (`timeout`) with `retryable: true`, `details.uploadId`, `details.nextPartNumber: 2`, `details.partSize`, `details.partCount`, `details.expiresAt` (on a fresh upload; omitted when re-failing inside a `--resume` session), and resume plus abort `nextSteps`

### Requirement: Resume an interrupted media upload
`capacities media upload <file>` SHALL support `--resume <id>`, `--part-size <bytes>`, and `--start-part <n>` to continue an existing pending upload session without re-initializing, uploading remaining parts from `<n>` through `Math.ceil(fileSize / partSize)` (or finalizing directly when `<n>` equals `partCount + 1`) and calling `POST /object/media/upload/complete`.

#### Scenario: Resuming an interrupted upload completes remaining parts and finalizes
- **WHEN** `capacities media upload ./large.bin --resume <uploadId> --part-size 10 --start-part 2` runs for a 25-byte file with a valid token
- **THEN** the CLI does not send `POST /object/media/upload`
- **AND** sends `PUT /object/media/upload/part` for `partNumber=2` (10 bytes) and `partNumber=3` (5 bytes), then `POST /object/media/upload/complete` with `{"id":"<uploadId>"}`
- **AND** returns `"changed": true` alongside the created media object with exit code 0

#### Scenario: Retryable failure on complete can resume directly at completion
- **WHEN** all parts of a 2-part upload succeed and `POST /object/media/upload/complete` fails with HTTP 429 or a timeout/5xx error
- **THEN** the CLI does not send `POST /object/media/upload/abort`, exits with the failure's semantic code, sets `details.nextPartNumber: null`, and provides `nextSteps` including `--start-part 3`, `capacities object get <uploadId>` (to verify whether completion already took effect on ambiguous timeouts/5xx), and `capacities media abort <uploadId>`
- **AND** running `capacities media upload ./file.bin --resume <uploadId> --part-size <partSize> --start-part 3` sends zero part uploads and calls `POST /object/media/upload/complete` directly

#### Scenario: Non-retryable or expired session failure on --resume does not auto-abort
- **WHEN** `capacities media upload ./file.bin --resume <uploadId> --part-size 10 --start-part 2` receives HTTP 404 (`cap_not_found`) or HTTP 400 (`cap_invalid_input`)
- **THEN** the CLI does not send `POST /object/media/upload/abort`
- **AND** for HTTP 404 (`not_found`, exit code 4) hints that the pending session may have expired or already completed and suggests `capacities object get <uploadId>` and starting a fresh `capacities media upload`
- **AND** for HTTP 400 (`invalid_input`, exit code 2) leaves the session intact (`details.aborted: false`) and suggests verifying resume parameters or running `capacities media abort <uploadId>`

#### Scenario: Invalid or conflicting resume flags fail locally
- **WHEN** `--part-size` or `--start-part` is passed without `--resume`, `--resume` is passed without `--part-size` or `--start-part`, `--resume` is combined with `--title`/`--collection`/`--file-type`/`--file-name`/`--data`, `--resume` has an unsafe/non-UUID value, `--part-size <= 0`, `--start-part < 1` (such as `0` or `-1`), or `--start-part` exceeds `Math.ceil(fileSize / partSize) + 1`
- **THEN** no API request is sent
- **AND** the command fails with exit code 2 (`usage_error` for missing/conflicting flag combinations, `invalid_input` for invalid values)

### Requirement: Offline dry run for media upload
`capacities media upload <file> --dry-run` SHALL validate local file existence, regular-file type, readability, non-zero byte size, and metadata (or resume options) without requiring a token and without sending any network request, writing a standard dry-run JSON result (`"dryRun": true` and `request` with redacted authorization header).

#### Scenario: Dry run previews initialization request offline without a token
- **WHEN** `capacities media upload ./diagram.png --title "Preview" --dry-run` runs with no token configured
- **THEN** zero network requests are sent and exit code is 0
- **AND** stdout contains `"dryRun": true` and `request.method: "POST"`, `request.url` ending in `/object/media/upload`, `request.body` containing `fileName`, `fileSize`, `fileType`, and `title`, and a redacted `Authorization` header

#### Scenario: Dry run rejects invalid or missing local file
- **WHEN** `capacities media upload /nonexistent/file.png --dry-run` or `capacities media upload ./empty.bin --dry-run` runs with no token
- **THEN** zero network requests are sent
- **AND** the command fails with `invalid_input` and exit code 2

#### Scenario: Resume dry run previews next binary part without dumping raw bytes
- **WHEN** `capacities media upload ./large.bin --resume 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --part-size 10 --start-part 2 --dry-run` runs with no token
- **THEN** zero network requests are sent and exit code is 0
- **AND** stdout contains `"dryRun": true`, `request.method: "PUT"`, `request.url` targeting `/object/media/upload/part`, `request.query` with `id` and `partNumber: "2"`, `Content-Type: application/octet-stream`, and a JSON metadata summary (`contentType`, `byteLength`) in `request.body` rather than raw binary bytes

### Requirement: Abort a pending media upload session
`capacities media abort [id]` SHALL send `POST /object/media/upload/abort` with `{"id":"<uuid>"}` and handle an empty HTTP 200 OK response without `api_error` or `response_schema_mismatch`, returning `{"changed":true,"id":"<uuid>","aborted":true}`.
It SHALL be a `write`, idempotent command (requiring no `--yes` confirmation) accepting positional `[id]` or `--data <inline|@file|->`, enforcing UUID identifier hardening, flag/`--data` conflict checks, and offline `--dry-run`.

#### Scenario: Abort pending upload with positional ID and empty 200 OK
- **WHEN** `capacities media abort 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` runs with a valid token and the API responds with HTTP 200 and an empty body
- **THEN** the CLI sends `POST /object/media/upload/abort` with `{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc"}`
- **AND** stderr is empty (no `api_error` and no `response_schema_mismatch` warning)
- **AND** stdout contains `{"changed":true,"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","aborted":true}` and exit code is 0

#### Scenario: Abort with --data and conflict rejection
- **WHEN** `capacities media abort --data '{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc"}'` runs with a valid token, and when `capacities media abort 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --data '{"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc"}'` runs
- **THEN** the `--data`-only invocation succeeds and returns `{"changed":true,"id":"7d2e7f8a-4c3b-4e1d-9f0a-123456789abc","aborted":true}`
- **AND** the conflicting invocation sends no API request and fails with `usage_error` (exit code 2) naming `id`

#### Scenario: Abort dry run, identifier hardening, pretty output, and API errors
- **WHEN** `capacities media abort 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc --dry-run`, `capacities media abort ../bad`, or `capacities media abort 7d2e7f8a-4c3b-4e1d-9f0a-123456789abc` against HTTP 404 / HTTP 401 / HTTP 429 runs
- **THEN** `--dry-run` works offline without a token and previews `POST /object/media/upload/abort` with redacted `Authorization`
- **AND** unsafe or non-UUID IDs fail locally with `invalid_input` (exit code 2) before any request is sent
- **AND** HTTP 404 maps to `not_found` (exit code 4), HTTP 401 maps to `not_authenticated` (exit code 3) without leaking the token, and HTTP 429 maps to `rate_limited` (exit code 5) without retrying

### Requirement: Media command discovery and schema manifest
`capacities schema` and root `capacities --help` SHALL list the `media` group, while `capacities schema media <subcommand>` and `capacities media <subcommand> --help` SHALL expose `media upload` (`effect: "write"`, `idempotent: false`) and `media abort` (`effect: "write"`, `idempotent: true`) with their input/output JSON Schemas, rate-limit notes (20/min init/complete/abort; 120/min parts), file-immutability note (`<file>` unchanged until upload completes), and runnable examples.

#### Scenario: Schema manifest and help expose media commands accurately
- **WHEN** `capacities --help`, `capacities media upload --help`, `capacities schema`, `capacities schema media upload`, and `capacities schema media abort` run offline with no token
- **THEN** root `capacities --help` lists the `media` group summary without duplicating per-command caveats
- **AND** `capacities media upload --help` and `capacities schema media upload` include the rate-limit notes and file-immutability note
- **AND** `capacities schema` lists the `media` group and sorted commands `media abort` (`effect: "write"`, `idempotent: true`) and `media upload` (`effect: "write"`, `idempotent: false`) with input/output JSON Schemas
