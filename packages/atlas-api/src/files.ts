import { AtlasApiError } from "./errors.js";
import { host } from "./host.js";

const MAX_NAME_BYTES = 255;
const MAX_CHUNK_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_PICK_TYPES = 16;
const PICK_CONTENT_TYPES = new Set([
  "image/*",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "application/json",
  "text/yaml",
  "application/yaml",
  "application/toml",
  "application/xml",
  "text/xml",
  "text/csv",
  "application/sql",
  "text/javascript",
  "text/typescript",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export interface SaveStart {
  suggestedName: string;
  contentType: "text/markdown";
  totalBytes: number;
}

export interface SaveHandle {
  id: string;
}

export interface SaveResult {
  fileName: string;
}

export interface PickFileRequest {
  allowedContentTypes: readonly string[];
  maxBytes: number;
}

export interface UserSelectedFile {
  handle: string;
  name: string;
  contentType: string;
  size: number;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit < 0x80) bytes += 1;
    else if (codeUnit < 0x800) bytes += 2;
    else if (
      codeUnit >= 0xd800
      && codeUnit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function invalid(message: string): never {
  throw new AtlasApiError("invalid-argument", message);
}

function validateSuggestedName(value: string): void {
  if (
    typeof value !== "string"
    || !value.trim()
    || value.includes("/")
    || value.includes("\\")
    || !value.endsWith(".md")
    || utf8Length(value) > MAX_NAME_BYTES
  ) {
    invalid("suggestedName must be a safe Markdown file name");
  }
}

function validateTotalBytes(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_TOTAL_BYTES) {
    invalid("totalBytes must be an integer from 0 through 16 MiB");
  }
}

function validateId(id: string): void {
  if (typeof id !== "string" || !id.trim()) invalid("save id is required");
}

function validatePick(request: PickFileRequest): void {
  if (
    !Array.isArray(request.allowedContentTypes)
    || request.allowedContentTypes.length < 1
    || request.allowedContentTypes.length > MAX_PICK_TYPES
    || request.allowedContentTypes.some(
      (contentType) => typeof contentType !== "string" || !PICK_CONTENT_TYPES.has(contentType),
    )
    || new Set(request.allowedContentTypes).size !== request.allowedContentTypes.length
  ) {
    invalid("allowedContentTypes contains an unsupported or duplicate type");
  }
  if (
    !Number.isInteger(request.maxBytes)
    || request.maxBytes < 1
    || request.maxBytes > MAX_TOTAL_BYTES
  ) {
    invalid("maxBytes must be an integer from 1 through 16 MiB");
  }
}

export const files = {
  async pick(request: PickFileRequest): Promise<UserSelectedFile | undefined> {
    validatePick(request);
    const result = await host.request<UserSelectedFile | null>("files.user-selected", {
      action: "pick",
      allowedContentTypes: [...request.allowedContentTypes],
      maxBytes: request.maxBytes,
    });
    return result ?? undefined;
  },
  async beginSave(request: SaveStart): Promise<SaveHandle | undefined> {
    validateSuggestedName(request.suggestedName);
    if (request.contentType !== "text/markdown") {
      invalid("contentType must be text/markdown");
    }
    validateTotalBytes(request.totalBytes);
    const result = await host.request<SaveHandle | null>("files.save", {
      action: "begin",
      ...request,
    });
    return result ?? undefined;
  },
  async appendSave(id: string, index: number, chunk: string): Promise<void> {
    validateId(id);
    if (!Number.isInteger(index) || index < 0) invalid("save chunk index is invalid");
    if (typeof chunk !== "string" || utf8Length(chunk) > MAX_CHUNK_BYTES) {
      invalid("save chunk is too large");
    }
    return host.request<void>("files.save", { action: "append", id, index, chunk });
  },
  async finishSave(id: string): Promise<SaveResult> {
    validateId(id);
    return host.request<SaveResult>("files.save", { action: "finish", id });
  },
  async cancelSave(id: string): Promise<void> {
    validateId(id);
    return host.request<void>("files.save", { action: "cancel", id });
  },
};
