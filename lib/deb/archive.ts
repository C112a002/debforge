import { decompress as zstdDecompress } from "fzstd";
import lzmaDecoder from "./lzma-decoder";
import { gzip, ungzip } from "pako";

export type TarEntry = {
  name: string;
  data: Uint8Array;
  mode: number;
  typeFlag?: string;
  linkName?: string;
};

export type ArMember = { name: string; data: Uint8Array };

const TAR_BLOCK = 512;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeUtf8(value: string): Uint8Array {
  return textEncoder.encode(value);
}

export function decodeUtf8(value: Uint8Array): string {
  return textDecoder.decode(value);
}

function readString(bytes: Uint8Array, start: number, length: number): string {
  const field = bytes.subarray(start, start + length);
  const nul = field.indexOf(0);
  return decodeUtf8(nul >= 0 ? field.subarray(0, nul) : field).trimEnd();
}

function parseOctal(bytes: Uint8Array): number {
  const value = decodeUtf8(bytes).replace(/\0/g, "").trim();
  if (!value) return 0;
  if (!/^[0-7]+$/.test(value)) throw new Error("封存中的 tar 數值欄位格式無效。");
  return Number.parseInt(value, 8);
}

function parsePax(bytes: Uint8Array): Record<string, string> {
  const result: Record<string, string> = {};
  let cursor = 0;
  while (cursor < bytes.length) {
    const space = bytes.indexOf(0x20, cursor);
    if (space < 0) break;
    const length = Number(decodeUtf8(bytes.subarray(cursor, space)));
    if (!Number.isInteger(length) || length <= 0 || cursor + length > bytes.length) break;
    const record = decodeUtf8(bytes.subarray(space + 1, cursor + length - 1));
    const equals = record.indexOf("=");
    if (equals > 0) result[record.slice(0, equals)] = record.slice(equals + 1);
    cursor += length;
  }
  return result;
}

export function parseTar(input: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingLongName = "";
  let pendingLongLink = "";
  let pendingPax: Record<string, string> = {};
  let globalPax: Record<string, string> = {};

  while (offset + TAR_BLOCK <= input.length) {
    const header = input.subarray(offset, offset + TAR_BLOCK);
    if (header.every((byte) => byte === 0)) break;

    const rawSize = parseOctal(header.subarray(124, 136));
    const dataStart = offset + TAR_BLOCK;
    const dataEnd = dataStart + rawSize;
    if (dataEnd > input.length) throw new Error("tar 封存內容不完整，無法安全讀取。");
    const blockCount = Math.ceil(rawSize / TAR_BLOCK);
    const body = input.slice(dataStart, dataEnd);
    const rawType = String.fromCharCode(header[156] || 48);

    if (rawType === "L") {
      pendingLongName = decodeUtf8(body).replace(/\0+$/g, "");
    } else if (rawType === "K") {
      pendingLongLink = decodeUtf8(body).replace(/\0+$/g, "");
    } else if (rawType === "x") {
      pendingPax = { ...pendingPax, ...parsePax(body) };
    } else if (rawType === "g") {
      globalPax = { ...globalPax, ...parsePax(body) };
    } else {
      const pax = { ...globalPax, ...pendingPax };
      const baseName = readString(header, 0, 100);
      const prefix = readString(header, 345, 155);
      let name = pendingLongName || pax.path || (prefix ? `${prefix}/${baseName}` : baseName);
      if (pax.path) name = pax.path;
      const linkName = pendingLongLink || pax.linkpath || readString(header, 157, 100);
      const typeFlag = rawType === "0" || rawType === "\0" ? "0" : rawType;
      const mode = parseOctal(header.subarray(100, 108)) || (typeFlag === "5" ? 0o755 : 0o644);
      entries.push({ name, data: body, mode, typeFlag, linkName });
      pendingLongName = "";
      pendingLongLink = "";
      pendingPax = {};
    }
    offset = dataStart + blockCount * TAR_BLOCK;
  }
  return entries;
}

function writeText(target: Uint8Array, start: number, length: number, value: string): void {
  const bytes = encodeUtf8(value);
  if (bytes.length > length) throw new Error(`tar 欄位過長：${value}`);
  target.set(bytes, start);
}

function writeOctal(target: Uint8Array, start: number, length: number, value: number): void {
  const octal = Math.max(0, Math.trunc(value)).toString(8);
  if (octal.length > length - 1) throw new Error("檔案大小或 tar 數值超出 USTAR 支援範圍。");
  writeText(target, start, length, `${octal.padStart(length - 1, "0")}\0`);
}

function splitUstarPath(path: string): { name: string; prefix: string } {
  const encoded = encodeUtf8(path);
  if (encoded.length <= 100) return { name: path, prefix: "" };
  const parts = path.split("/");
  for (let i = parts.length - 1; i > 0; i -= 1) {
    const name = parts.slice(i).join("/");
    const prefix = parts.slice(0, i).join("/");
    if (encodeUtf8(name).length <= 100 && encodeUtf8(prefix).length <= 155) return { name, prefix };
  }
  throw new Error(`檔案路徑太長，無法以 USTAR 安全封裝：${path}`);
}

function createTarHeader(entry: TarEntry): Uint8Array {
  const header = new Uint8Array(TAR_BLOCK);
  const split = splitUstarPath(entry.name);
  writeText(header, 0, 100, split.name);
  writeOctal(header, 100, 8, entry.mode || 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, entry.data.length);
  writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));
  header.fill(0x20, 148, 156);
  header[156] = (entry.typeFlag || "0").charCodeAt(0);
  if (entry.linkName) writeText(header, 157, 100, entry.linkName);
  writeText(header, 257, 6, "ustar\0");
  writeText(header, 263, 2, "00");
  writeText(header, 265, 32, "root");
  writeText(header, 297, 32, "root");
  writeText(header, 345, 155, split.prefix);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  writeText(header, 148, 8, `${checksum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

export function buildTar(entries: TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const entry of entries) {
    if (!entry.name || entry.name.includes("\0")) throw new Error("tar 檔案名稱無效。");
    const header = createTarHeader(entry);
    const size = entry.data.length;
    const paddedSize = Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
    const padded = new Uint8Array(paddedSize);
    padded.set(entry.data);
    chunks.push(header, padded);
    total += header.length + padded.length;
  }
  chunks.push(new Uint8Array(TAR_BLOCK * 2));
  total += TAR_BLOCK * 2;
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

export function packTarGzip(entries: TarEntry[]): Uint8Array {
  return gzip(buildTar(entries), { level: 9 });
}

export function unpackTarMember(bytes: Uint8Array, memberName: string): TarEntry[] {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      return parseTar(ungzip(bytes));
    } catch {
      throw new Error(`${memberName} 的 gzip/tar 封存損壞或格式不支援。`);
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) {
    try {
      return parseTar(zstdDecompress(bytes));
    } catch {
      throw new Error(`${memberName} 的 zstd/tar 封存損壞或格式不支援。`);
    }
  }
  if (memberName.endsWith(".lzma")) {
    try {
      const decoded = lzmaDecoder.LZMA.decompress(Array.from(bytes));
      const tarBytes = typeof decoded === "string" ? encodeUtf8(decoded) : Uint8Array.from(decoded);
      return parseTar(tarBytes);
    } catch {
      throw new Error(`${memberName} 的 lzma/tar 封存損壞或格式不支援。`);
    }
  }
  if (bytes.length >= 6 && bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a) {
    throw new Error(`${memberName} 使用 xz 壓縮；目前版本支援 gzip、lzma、zstd 或未壓縮 tar。`);
  }
  if (bytes.length >= 3 && bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68) {
    throw new Error(`${memberName} 使用 bzip2 壓縮；目前版本支援 gzip、lzma、zstd 或未壓縮 tar。`);
  }
  return parseTar(bytes);
}

export function buildAr(members: ArMember[]): Uint8Array {
  const chunks: Uint8Array[] = [encodeUtf8("!<arch>\n")];
  let total = 8;
  for (const member of members) {
    if (member.name.length > 15 || /[\n/]/.test(member.name)) {
      throw new Error(`ar 成員名稱無效或過長：${member.name}`);
    }
    const header = new Uint8Array(60);
    header.fill(0x20);
    writeText(header, 0, 16, `${member.name}/`);
    writeText(header, 16, 12, "0");
    writeText(header, 28, 6, "0");
    writeText(header, 34, 6, "0");
    writeText(header, 40, 8, "100644");
    writeText(header, 48, 10, String(member.data.length));
    writeText(header, 58, 2, "`\n");
    chunks.push(header, member.data);
    total += header.length + member.data.length;
    if (member.data.length % 2) {
      chunks.push(new Uint8Array([0x0a]));
      total += 1;
    }
  }
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

export function parseAr(bytes: Uint8Array): ArMember[] {
  if (decodeUtf8(bytes.subarray(0, 8)) !== "!<arch>\n") throw new Error("檔案不是有效的 Debian ar 封裝。");
  const members: ArMember[] = [];
  let offset = 8;
  while (offset + 60 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 60);
    if (decodeUtf8(header.subarray(58, 60)) !== "`\n") throw new Error("ar 成員標頭無效；檔案可能已損壞。");
    let name = readString(header, 0, 16).replace(/\/$/, "");
    const sizeText = readString(header, 48, 10);
    if (!/^\d+$/.test(sizeText)) throw new Error("ar 成員大小欄位無效。");
    const size = Number(sizeText);
    const start = offset + 60;
    const end = start + size;
    if (end > bytes.length) throw new Error("ar 封存成員被截斷。");
    // BSD extended names are not needed for Debian's three required members.
    if (!name.startsWith("#1/")) members.push({ name, data: bytes.slice(start, end) });
    offset = end + (size % 2);
  }
  return members;
}

export function ensureRootlessPayload(entries: TarEntry[]): TarEntry[] {
  return entries.map((entry) => {
    const pieces = entry.name
      .replace(/\\/g, "/")
      .replace(/^(?:\.\/)+/, "")
      .replace(/^\/+/, "")
      .split("/")
      .filter((part) => part && part !== ".");
    if (pieces.some((part) => part === "..")) throw new Error(`封存含有不安全路徑，已拒絕匯入：${entry.name}`);
    const path = pieces.join("/");
    if (!path) return { ...entry, name: "." };
    if (path === "var/jb" || path.startsWith("var/jb/")) return { ...entry, name: path };
    return { ...entry, name: `var/jb/${path}` };
  });
}

export function normalizeRootlessPath(value: string): string {
  let path = value.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  path = path.replace(/^\.\//, "");
  if (!path) throw new Error("請輸入安裝目錄或檔案路徑。");
  const parts = path.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) throw new Error("安裝路徑不可包含 . 或 ..。");
  if (parts[0] !== "var" || parts[1] !== "jb") parts.unshift("var", "jb");
  if (parts.length < 3) throw new Error("請提供 /var/jb 下的實際安裝路徑。");
  return parts.join("/");
}
