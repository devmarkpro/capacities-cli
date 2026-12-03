import { constants as fsConstants } from "node:fs";
import { type FileHandle, open, stat } from "node:fs/promises";
import { basename } from "node:path";
import {
  type AbortMediaUploadBody,
  type InitMediaUploadBody,
  initMediaUploadBodySchema,
  initMediaUploadResponseSchema,
  uploadMediaPartResponseSchema,
} from "@capacities/api";
import { z } from "zod";
import { API_ROUTES } from "../../api/routes";
import {
  type AnyCommandDefinition,
  type CommandExecutionContext,
  defineCommand,
  type RawCommandInput,
} from "../../cli/command";
import { CLI_NAME } from "../../cli/constants";
import { DryRunInterrupt } from "../../core/dry-run";
import { CliError, toCliError } from "../../core/errors";
import { mergeBody, validateInput } from "../../core/input";
import { formatShellCommand } from "../../core/shell-quote";
import { formatFields } from "../../core/style";
import {
  API_ENVIRONMENT,
  attachChangedFlag,
  createApiClient,
  isPlainRecord,
  mutatedObjectOutputSchema,
  renderObjectText,
  uuidIdentifierSchema,
} from "../object/shared";
import { inferMimeType } from "./mime";

const mediaUploadInputSchema = z
  .object({
    file: z.string().min(1),
    fileName: initMediaUploadBodySchema.shape.fileName.optional(),
    fileType: initMediaUploadBodySchema.shape.fileType,
    title: initMediaUploadBodySchema.shape.title,
    collections: z.array(uuidIdentifierSchema).optional(),
    resume: uuidIdentifierSchema.optional(),
    partSize: z.number().int().positive().optional(),
    startPart: z.number().int().min(1).optional(),
  })
  .superRefine((data, ctx) => {
    const resumeFlags = [
      data.resume !== undefined,
      data.partSize !== undefined,
      data.startPart !== undefined,
    ];
    const presentCount = resumeFlags.filter(Boolean).length;
    if (presentCount > 0 && presentCount < 3) {
      ctx.addIssue({
        code: "custom",
        message: "Resuming requires all three of `resume`, `partSize`, and `startPart`.",
      });
    }
  });

const FORBIDDEN_MEDIA_UPLOAD_DATA_FIELDS = [
  {
    key: "fileSize",
    message:
      'The "fileSize" field cannot be set in --data because file size is always measured from <file>.',
    hint: 'Remove "fileSize" from --data.',
  },
  {
    key: "resume",
    message: 'The "resume" field cannot be set in --data; use --resume <id> instead.',
    hint: 'Remove "resume" from --data.',
  },
  {
    key: "partSize",
    message: 'The "partSize" field cannot be set in --data; use --part-size <bytes> instead.',
    hint: 'Remove "partSize" from --data.',
  },
  {
    key: "startPart",
    message: 'The "startPart" field cannot be set in --data; use --start-part <n> instead.',
    hint: 'Remove "startPart" from --data.',
  },
] as const;

const mediaAbortInputSchema = z.object({
  id: uuidIdentifierSchema,
});

const mediaAbortOutputSchema = z.object({
  changed: z.boolean(),
  id: z.uuid(),
  aborted: z.boolean(),
});

const RESUME_ONLY_FLAGS = new Set(["--resume", "--part-size", "--start-part"]);

const INIT_METADATA_FLAGS = new Set([
  "--title",
  "--collection",
  "--file-type",
  "--file-name",
  "--data",
]);

const STRIP_ON_RESUME_FLAGS = new Set([...RESUME_ONLY_FLAGS, ...INIT_METADATA_FLAGS]);

const MEDIA_UPLOAD_VALUE_FLAGS = new Set([
  "--output",
  "--fields",
  "--timeout",
  ...STRIP_ON_RESUME_FLAGS,
]);

function hasFlag(raw: RawCommandInput, key: string): boolean {
  return Object.hasOwn(raw.flags, key) && raw.flags[key] !== undefined;
}

function stripFlagsFromArgv(
  argv: readonly string[],
  flagsToStrip: ReadonlySet<string>,
): { readonly cleaned: string[]; readonly tail: readonly string[] } {
  const cleaned: string[] = [];
  let tail: readonly string[] = [];

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === undefined) continue;
    if (token === "--") {
      tail = argv.slice(index);
      break;
    }
    if (flagsToStrip.has(token)) {
      index += 1;
      continue;
    }
    const equalsIndex = token.indexOf("=");
    if (equalsIndex !== -1 && flagsToStrip.has(token.slice(0, equalsIndex))) {
      continue;
    }
    cleaned.push(token);
    if (MEDIA_UPLOAD_VALUE_FLAGS.has(token) && index + 1 < argv.length) {
      const value = argv[index + 1];
      if (value !== undefined) {
        cleaned.push(value);
      }
      index += 1;
    }
  }

  return { cleaned, tail };
}

/**
 * Builds a clean resume argv by removing prior resume flags and init-only metadata flags/data
 * while preserving global options and positional arguments (including anything after a real `--`
 * argument delimiter, without confusing `--` passed as an option value).
 */
export function buildMediaUploadResumeArgv(
  argv: readonly string[],
  resume: {
    readonly uploadId: string;
    readonly partSize: number;
    readonly startPart: number;
  },
): string[] {
  const { cleaned, tail } = stripFlagsFromArgv(argv, STRIP_ON_RESUME_FLAGS);
  return [
    ...cleaned,
    "--resume",
    resume.uploadId,
    "--part-size",
    String(resume.partSize),
    "--start-part",
    String(resume.startPart),
    ...tail,
  ];
}

/**
 * Builds a fresh-upload recovery argv by reusing the original upload arguments and stripping only
 * resume coordinates while preserving metadata options, global options, and any real `--` tail
 * (also inserting `--` before a dash-prefixed positional file path if none was present).
 */
export function buildMediaUploadFreshArgv(argv: readonly string[], filePath?: string): string[] {
  const { cleaned, tail } = stripFlagsFromArgv(argv, RESUME_ONLY_FLAGS);
  if (tail.length === 0 && filePath?.startsWith("-")) {
    let fileIndex = -1;
    for (let index = 0; index < cleaned.length; index++) {
      const token = cleaned[index];
      if (token === undefined) continue;
      if (MEDIA_UPLOAD_VALUE_FLAGS.has(token)) {
        index += 1;
        continue;
      }
      if (token === filePath) {
        fileIndex = index;
      }
    }
    if (fileIndex !== -1) {
      return [...cleaned.slice(0, fileIndex), ...cleaned.slice(fileIndex + 1), "--", filePath];
    }
  }
  return [...cleaned, ...tail];
}

async function normalizeMediaUploadInput(raw: RawCommandInput): Promise<Record<string, unknown>> {
  const hasResume = hasFlag(raw, "resume");
  const hasPartSize = hasFlag(raw, "partSize");
  const hasStartPart = hasFlag(raw, "startPart");
  const hasAnyResume = hasResume || hasPartSize || hasStartPart;

  if (hasAnyResume && (!hasResume || !hasPartSize || !hasStartPart)) {
    const missing: string[] = [];
    if (!hasResume) missing.push("--resume");
    if (!hasPartSize) missing.push("--part-size");
    if (!hasStartPart) missing.push("--start-part");
    throw new CliError(
      "usage_error",
      `Resuming a media upload requires --resume, --part-size, and --start-part together (missing: ${missing.join(", ")}).`,
      {
        hint: "Pass --resume <id> --part-size <bytes> --start-part <n>, or omit all three to start a new upload.",
        details: { missing },
      },
    );
  }

  const hasInitFlags =
    hasFlag(raw, "title") ||
    hasFlag(raw, "collection") ||
    hasFlag(raw, "fileType") ||
    hasFlag(raw, "fileName");

  if (hasAnyResume && (hasInitFlags || raw.readData !== undefined)) {
    throw new CliError(
      "usage_error",
      "Cannot combine --resume with initialization metadata flags (--title, --collection, --file-type, --file-name) or --data.",
      {
        hint: "Metadata was already fixed when the upload session was initialized; remove metadata flags and --data when resuming.",
        details: { option: "--resume" },
      },
    );
  }

  const topLevelFlags: Record<string, unknown> = { ...raw.args };
  for (const key of ["title", "fileType", "fileName", "resume", "partSize", "startPart"] as const) {
    if (hasFlag(raw, key)) {
      topLevelFlags[key] = raw.flags[key];
    }
  }

  let base: Record<string, unknown>;
  if (raw.readData !== undefined) {
    const rawBody = await raw.readData();
    if (isPlainRecord(rawBody)) {
      for (const forbidden of FORBIDDEN_MEDIA_UPLOAD_DATA_FIELDS) {
        if (Object.hasOwn(rawBody, forbidden.key)) {
          throw new CliError("usage_error", forbidden.message, {
            hint: forbidden.hint,
            details: { field: forbidden.key },
          });
        }
      }
    }
    base = mergeBody(rawBody, topLevelFlags);
  } else {
    base = { ...topLevelFlags };
  }

  if (hasFlag(raw, "collection")) {
    if (Object.hasOwn(base, "collections")) {
      throw new CliError(
        "usage_error",
        'The "collections" field is set both by --collection and by --data.',
        {
          hint: 'Set "collections" in one place only.',
          details: { field: "collections" },
        },
      );
    }
    base.collections = raw.flags.collection;
  }

  return base;
}

async function openUploadFile(
  filePath: string,
): Promise<{ readonly handle: FileHandle; readonly fileSize: number }> {
  if (filePath === "-") {
    throw new CliError(
      "invalid_input",
      'Reading binary media uploads from standard input ("-") is not supported.',
      {
        hint: "Pass a path to a local regular file so the CLI can measure fileSize and upload parts.",
        details: {
          issues: [{ path: "file", message: "Standard input is not supported for media uploads." }],
        },
      },
    );
  }

  let preStats: Awaited<ReturnType<typeof stat>>;
  try {
    preStats = await stat(filePath);
  } catch (error) {
    throw new CliError("invalid_input", `Cannot open file "${filePath}".`, {
      hint: "Check that the file exists, is a regular file, and is readable.",
      details: {
        path: filePath,
        reason: error instanceof Error ? error.message : String(error),
      },
    });
  }

  if (!preStats.isFile()) {
    throw new CliError("invalid_input", `Path "${filePath}" is not a regular file.`, {
      hint: "Pass a regular file path (directories, pipes, and special files are not supported).",
      details: { path: filePath },
    });
  }

  let handle: FileHandle;
  try {
    const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0);
    handle = await open(filePath, openFlags);
  } catch (error) {
    throw new CliError("invalid_input", `Cannot open file "${filePath}".`, {
      hint: "Check that the file exists, is a regular file, and is readable.",
      details: {
        path: filePath,
        reason: error instanceof Error ? error.message : String(error),
      },
    });
  }

  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw new CliError("invalid_input", `Path "${filePath}" is not a regular file.`, {
        hint: "Pass a regular file path (directories, pipes, and special files are not supported).",
        details: { path: filePath },
      });
    }
    if (!Number.isInteger(stats.size) || stats.size <= 0) {
      throw new CliError("invalid_input", `File "${filePath}" is empty (0 bytes).`, {
        hint: "Capacities media uploads require a non-empty file.",
        details: { path: filePath, fileSize: stats.size },
      });
    }
    return { handle, fileSize: stats.size };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

/**
 * Reads exactly `expectedLength` bytes starting at `offset` from an open file handle into a single
 * part buffer, keeping peak memory bounded to O(partSize) and failing cleanly on truncation.
 */
export async function readFilePart(
  handle: FileHandle,
  offset: number,
  expectedLength: number,
  filePath: string,
): Promise<Uint8Array> {
  const buffer = new Uint8Array(expectedLength);
  let bytesRead = 0;
  while (bytesRead < expectedLength) {
    const result = await handle.read(
      buffer,
      bytesRead,
      expectedLength - bytesRead,
      offset + bytesRead,
    );
    if (result.bytesRead === 0) {
      throw new CliError(
        "invalid_input",
        `File "${filePath}" shrank while uploading (expected ${expectedLength} bytes at offset ${offset}, got ${bytesRead}).`,
        {
          hint: "Ensure the file is not modified while uploading, then retry.",
          details: { path: filePath, offset, expectedLength, bytesRead },
        },
      );
    }
    bytesRead += result.bytesRead;
  }
  return buffer;
}

async function attemptCleanupAbort(
  client: Awaited<ReturnType<typeof createApiClient>>,
  uploadId: string,
  context: CommandExecutionContext,
): Promise<boolean> {
  try {
    await client.callRoute(API_ROUTES.mediaUploadAbort, { body: { id: uploadId } });
    return true;
  } catch (abortErr) {
    const abortCliError = toCliError(abortErr);
    context.output.warning({
      code: "media_upload_abort_failed",
      message: `Failed to abort pending media upload ${uploadId}: ${abortCliError.message}`,
    });
    return false;
  }
}

async function uploadPartsAndComplete(options: {
  readonly client: Awaited<ReturnType<typeof createApiClient>>;
  readonly context: CommandExecutionContext;
  readonly handle: FileHandle;
  readonly filePath: string;
  readonly fileSize: number;
  readonly uploadId: string;
  readonly partSize: number;
  readonly partCount: number;
  readonly startPart: number;
  readonly isResume: boolean;
  readonly expiresAt?: string | undefined;
}): Promise<z.output<typeof mutatedObjectOutputSchema>> {
  const {
    client,
    context,
    handle,
    filePath,
    fileSize,
    uploadId,
    partSize,
    partCount,
    startPart,
    isResume,
    expiresAt,
  } = options;
  let currentPartNumber: number | null = startPart <= partCount ? startPart : null;

  try {
    for (let partNumber = startPart; partNumber <= partCount; partNumber++) {
      currentPartNumber = partNumber;
      const offset = (partNumber - 1) * partSize;
      const expectedLength = Math.min(partSize, fileSize - offset);
      const chunk = await readFilePart(handle, offset, expectedLength, filePath);
      const partRaw = await client.callRoute(API_ROUTES.mediaUploadPart, {
        query: { id: uploadId, partNumber },
        binaryBody: chunk,
      });
      const parsedPart = uploadMediaPartResponseSchema.safeParse(partRaw);
      if (
        !parsedPart.success ||
        parsedPart.data.number !== partNumber ||
        parsedPart.data.size !== expectedLength
      ) {
        throw new CliError(
          "api_error",
          `Capacities API returned an unexpected response for media upload part ${partNumber}.`,
          {
            hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
            details: {
              expectedPartNumber: partNumber,
              expectedPartSize: expectedLength,
            },
          },
        );
      }
    }
    currentPartNumber = null;
    const completed = await client.callRoute(API_ROUTES.mediaUploadComplete, {
      body: { id: uploadId },
    });
    return attachChangedFlag(completed);
  } catch (error) {
    if (error instanceof DryRunInterrupt) {
      throw error;
    }
    const cliError = toCliError(error);
    const abortCommand = formatShellCommand(CLI_NAME, ["media", "abort", uploadId]);
    const freshUploadArgv = buildMediaUploadFreshArgv(context.argv, filePath);
    const freshUploadCommand = formatShellCommand(CLI_NAME, freshUploadArgv);

    if (cliError.retryable) {
      const resumeStartPart = currentPartNumber ?? partCount + 1;
      const resumeArgv = buildMediaUploadResumeArgv(context.argv, {
        uploadId,
        partSize,
        startPart: resumeStartPart,
      });
      const resumeCommand = formatShellCommand(CLI_NAME, resumeArgv);
      const objectGetArgv = ["object", "get", uploadId];
      const objectGetCommand = formatShellCommand(CLI_NAME, objectGetArgv);
      const retryAfterSeconds =
        typeof cliError.details?.retryAfterSeconds === "number"
          ? cliError.details.retryAfterSeconds
          : undefined;
      const expiresAtMs = expiresAt !== undefined ? Date.parse(expiresAt) : Number.NaN;
      const sessionExpiresBeforeRetry =
        retryAfterSeconds !== undefined &&
        Number.isFinite(expiresAtMs) &&
        Date.now() + retryAfterSeconds * 1000 >= expiresAtMs;
      const retryAfter =
        retryAfterSeconds !== undefined
          ? `Wait ${retryAfterSeconds} seconds, then resume`
          : "Resume";
      const targetLabel =
        currentPartNumber !== null
          ? `part ${currentPartNumber} of ${partCount}`
          : "upload completion";

      const nextSteps = sessionExpiresBeforeRetry
        ? [
            ...(currentPartNumber === null
              ? [
                  {
                    command: objectGetCommand,
                    description:
                      "Check whether the media object was already created before starting a new upload.",
                  },
                ]
              : []),
            {
              command: freshUploadCommand,
              description: `Start a fresh multipart upload after waiting ${retryAfterSeconds} seconds (session ${uploadId} expires at ${expiresAt}).`,
            },
          ]
        : [
            {
              command: resumeCommand,
              description:
                currentPartNumber !== null
                  ? `Resume the pending upload from part ${currentPartNumber} of ${partCount}.`
                  : "Complete the pending media upload (all parts were uploaded).",
            },
            ...(currentPartNumber === null
              ? [
                  {
                    command: objectGetCommand,
                    description:
                      "Check whether the media object was already created before retrying completion.",
                  },
                ]
              : []),
            {
              command: abortCommand,
              description: "Abort the pending media upload session instead of resuming.",
            },
          ];

      const primaryRecoveryArgv = sessionExpiresBeforeRetry
        ? currentPartNumber === null
          ? objectGetArgv
          : freshUploadArgv
        : resumeArgv;

      const hint = sessionExpiresBeforeRetry
        ? currentPartNumber === null
          ? `Wait ${retryAfterSeconds} seconds; upload session ${uploadId} expires at ${expiresAt} before the retry window opens. Check \`capacities object get ${uploadId}\` first, or start a fresh upload.`
          : `Wait ${retryAfterSeconds} seconds; upload session ${uploadId} expires at ${expiresAt} before the retry window opens. Start a fresh upload instead of resuming.`
        : `${retryAfter} from ${targetLabel} with --resume ${uploadId} --part-size ${partSize} --start-part ${resumeStartPart}, or abort with \`capacities media abort ${uploadId}\`.`;

      throw new CliError(cliError.code, cliError.message, {
        hint,
        details: {
          ...cliError.details,
          uploadId,
          nextPartNumber: currentPartNumber,
          partSize,
          partCount,
          fileSize,
          ...(expiresAt !== undefined && { expiresAt }),
          argv: [CLI_NAME, ...primaryRecoveryArgv],
          shell: process.platform === "win32" ? "powershell" : "posix",
        },
        nextSteps,
        cause: cliError,
      });
    }

    const completeLookupStep =
      currentPartNumber === null
        ? [
            {
              command: formatShellCommand(CLI_NAME, ["object", "get", uploadId]),
              description: "Check whether the media object was already created.",
            },
          ]
        : [];

    if (isResume) {
      const isNotFound = cliError.code === "not_found";
      const nextSteps = isNotFound
        ? [
            {
              command: formatShellCommand(CLI_NAME, ["object", "get", uploadId]),
              description: "Check whether this upload already completed as a media object.",
            },
            {
              command: freshUploadCommand,
              description: "Start a fresh multipart upload if the pending session expired.",
            },
          ]
        : [
            ...(cliError.nextSteps ?? []),
            ...completeLookupStep,
            {
              command: abortCommand,
              description: "Abort the pending media upload session if you do not plan to resume.",
            },
          ];

      throw new CliError(cliError.code, cliError.message, {
        hint: isNotFound
          ? `Pending upload ${uploadId} was not found; it may have expired or already completed.`
          : (cliError.hint ?? "Verify your resume parameters or abort the pending upload."),
        details: {
          ...cliError.details,
          uploadId,
          fileSize,
          aborted: false,
        },
        nextSteps,
        cause: cliError,
      });
    }

    const aborted = await attemptCleanupAbort(client, uploadId, context);
    const manualAbortStep = aborted
      ? []
      : [
          {
            command: abortCommand,
            description: "Manually abort the orphaned media upload session.",
          },
        ];
    const nextSteps = [...(cliError.nextSteps ?? []), ...completeLookupStep, ...manualAbortStep];

    throw new CliError(cliError.code, cliError.message, {
      ...(cliError.hint !== undefined && { hint: cliError.hint }),
      details: {
        ...cliError.details,
        uploadId,
        fileSize,
        aborted,
      },
      ...(nextSteps.length > 0 && { nextSteps }),
      cause: cliError,
    });
  }
}

export const mediaUploadCommand = defineCommand({
  path: ["media", "upload"],
  summary: "Upload a local file to Capacities via multipart media upload.",
  description:
    "Use this command to upload a local image, PDF, audio, video, or other file via POST /object/media/upload, chunked binary PUT /object/media/upload/part requests, and POST /object/media/upload/complete. Follows server-provided partSize and partCount and reads parts lazily; callers must keep the file unchanged until upload completes (same-size in-place edits are not detected and can produce a mixed-version object). Rate limits: 20 requests/min for init, complete, and abort; 120 requests/min for parts. Non-retryable fresh-upload failures auto-abort; retryable failures (429, 5xx, timeout, network) leave the session active so you can resume with --resume, --part-size, and --start-part.",
  effect: "write",
  idempotent: false,
  acceptsData: true,
  arguments: [
    {
      syntax: "<file>",
      name: "file",
      description: "Path to the local regular file to upload.",
      required: true,
    },
  ],
  options: [
    {
      flags: "--title <title>",
      name: "title",
      description: "Optional object title (defaults to the file name).",
      type: "string",
    },
    {
      flags: "--collection <id>",
      name: "collection",
      description: "Collection UUID to assign (repeatable).",
      type: "string",
      repeatable: true,
    },
    {
      flags: "--file-type <mime>",
      name: "fileType",
      description: "Override MIME type (inferred from file extension when omitted).",
      type: "string",
    },
    {
      flags: "--file-name <name>",
      name: "fileName",
      description:
        "Override the file name sent to Capacities (defaults to the basename of <file>).",
      type: "string",
    },
    {
      flags: "--resume <id>",
      name: "resume",
      description:
        "Resume an existing pending upload UUID (requires --part-size and --start-part).",
      type: "string",
    },
    {
      flags: "--part-size <bytes>",
      name: "partSize",
      description: "Server-assigned part size in bytes when resuming an upload.",
      type: "number",
    },
    {
      flags: "--start-part <n>",
      name: "startPart",
      description:
        "1-based part number to resume from (or partCount + 1 to finalize completion directly).",
      type: "number",
    },
  ],
  normalizeInput: normalizeMediaUploadInput,
  examples: [
    {
      command: 'capacities media upload ./diagram.png --title "Architecture diagram"',
      description: "Upload a local PNG file with a custom title.",
    },
    {
      command:
        "capacities media upload ./report.pdf --collection f17f3a74-1c5e-4e43-8a7f-f0c7d0f13c01 --dry-run",
      description: "Validate the local file and preview POST /object/media/upload offline.",
    },
    {
      command:
        "capacities media upload ./large.mp4 --resume 9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05 --part-size 5242880 --start-part 121",
      description: "Resume an interrupted upload starting at part 121.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: mediaUploadInputSchema,
  output: mutatedObjectOutputSchema,
  renderText(data, style) {
    return renderObjectText(data, style, "Uploaded media object");
  },
  async run(input, context) {
    const { handle, fileSize } = await openUploadFile(input.file);
    try {
      if (
        input.resume !== undefined &&
        input.partSize !== undefined &&
        input.startPart !== undefined
      ) {
        const { partSize, startPart } = input;
        const partCount = Math.ceil(fileSize / partSize);
        if (startPart > partCount + 1) {
          const message = `startPart (${startPart}) exceeds partCount + 1 (${partCount + 1}) for a ${fileSize}-byte file with partSize ${partSize}.`;
          throw new CliError("invalid_input", `Invalid input: startPart: ${message}`, {
            hint: `Use --start-part between 1 and ${partCount + 1}.`,
            details: { issues: [{ path: "startPart", message }] },
          });
        }
        const client = await createApiClient(context, { allowDryRunWithoutToken: true });
        return await uploadPartsAndComplete({
          client,
          context,
          handle,
          filePath: input.file,
          fileSize,
          uploadId: input.resume,
          partSize,
          partCount,
          startPart,
          isResume: true,
        });
      }

      const fileName = input.fileName ?? basename(input.file);
      const fileType = input.fileType ?? inferMimeType(fileName);
      const initBody: InitMediaUploadBody = validateInput(initMediaUploadBodySchema, {
        fileName,
        fileSize,
        ...(fileType !== undefined && { fileType }),
        ...(input.title !== undefined && { title: input.title }),
        ...(input.collections !== undefined && { collections: input.collections }),
      });

      const client = await createApiClient(context, { allowDryRunWithoutToken: true });
      const initRaw = await client.callRoute(API_ROUTES.mediaUploadInit, { body: initBody });
      const parsedInit = initMediaUploadResponseSchema.safeParse(initRaw);

      if (
        !parsedInit.success ||
        parsedInit.data.fileSize !== fileSize ||
        parsedInit.data.partCount !== Math.ceil(fileSize / parsedInit.data.partSize)
      ) {
        const initUploadId =
          isPlainRecord(initRaw) &&
          typeof initRaw.id === "string" &&
          z.uuid().safeParse(initRaw.id).success
            ? initRaw.id
            : undefined;
        let aborted: boolean | undefined;
        if (initUploadId !== undefined) {
          aborted = await attemptCleanupAbort(client, initUploadId, context);
        }
        throw new CliError(
          "api_error",
          "Capacities API returned an invalid media upload initialization response.",
          {
            hint: "Verify CAPACITIES_API_URL points to the Capacities API and retry.",
            details: {
              fileSize,
              ...(initUploadId !== undefined && { uploadId: initUploadId, aborted }),
            },
            ...(initUploadId !== undefined &&
              aborted === false && {
                nextSteps: [
                  {
                    command: formatShellCommand(CLI_NAME, ["media", "abort", initUploadId]),
                    description: "Manually abort the orphaned media upload session.",
                  },
                ],
              }),
          },
        );
      }

      const init = parsedInit.data;
      return await uploadPartsAndComplete({
        client,
        context,
        handle,
        filePath: input.file,
        fileSize,
        uploadId: init.id,
        partSize: init.partSize,
        partCount: init.partCount,
        startPart: 1,
        isResume: false,
        expiresAt: init.expiresAt,
      });
    } finally {
      await handle.close();
    }
  },
});

export const mediaAbortCommand = defineCommand({
  path: ["media", "abort"],
  summary: "Abort a pending multipart media upload session.",
  description:
    "Use this command to cancel an interrupted or abandoned pending media upload via POST /object/media/upload/abort (empty 200 OK). Does not require --yes because it only cancels an uncommitted expiring upload session. Rate limit: 20 requests/min.",
  effect: "write",
  idempotent: true,
  acceptsData: true,
  arguments: [
    {
      syntax: "[id]",
      name: "id",
      description:
        "UUID of the pending upload session to abort (required unless provided in --data).",
      required: false,
    },
  ],
  examples: [
    {
      command: "capacities media abort 9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05",
      description: "Cancel a pending multipart media upload.",
    },
    {
      command: 'capacities media abort --data \'{"id":"9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05"}\'',
      description: "Abort a pending upload using a JSON body.",
    },
    {
      command: "capacities media abort 9f52b18c-6e24-4a51-9b30-2c4d6f8e1a05 --dry-run",
      description: "Preview the POST /object/media/upload/abort request offline.",
    },
  ],
  environment: API_ENVIRONMENT,
  input: mediaAbortInputSchema,
  output: mediaAbortOutputSchema,
  renderText(data, style) {
    return formatFields(
      [
        ["Status", "Aborted media upload"],
        ["ID", data.id],
        ["Aborted", String(data.aborted)],
      ],
      style,
    );
  },
  async run(input, context) {
    const body: AbortMediaUploadBody = { id: input.id };
    const client = await createApiClient(context, { allowDryRunWithoutToken: true });
    await client.callRoute(API_ROUTES.mediaUploadAbort, { body });
    return {
      changed: true,
      id: input.id,
      aborted: true,
    };
  },
});

export const MEDIA_COMMANDS: readonly AnyCommandDefinition[] = [
  mediaUploadCommand,
  mediaAbortCommand,
];
