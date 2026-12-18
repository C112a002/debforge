import { decodeUtf8, encodeUtf8 } from "./archive";

export type ControlFields = Record<string, string>;

export function parseControl(bytes: Uint8Array): ControlFields {
  const text = decodeUtf8(bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const fields: ControlFields = {};
  let currentKey = "";
  for (const line of text.split("\n")) {
    if (!line) continue;
    if (/^[ \t]/.test(line)) {
      if (currentKey) fields[currentKey] += `\n${line.replace(/^[ \t]/, "")}`;
      continue;
    }
    const match = line.match(/^([A-Za-z0-9][A-Za-z0-9-]*):[ \t]?(.*)$/);
    if (!match) throw new Error("control 檔案有無法識別的欄位，請確認原始 .deb 是否完整。");
    currentKey = match[1];
    fields[currentKey] = match[2];
  }
  return fields;
}

const FIELD_ORDER = [
  "Package",
  "Name",
  "Version",
  "Architecture",
  "Description",
  "Maintainer",
  "Author",
  "Section",
  "Depends",
  "Rootless",
  "Icon",
];

export function serializeControl(fields: ControlFields): Uint8Array {
  const keys = [...FIELD_ORDER.filter((key) => key in fields), ...Object.keys(fields).filter((key) => !FIELD_ORDER.includes(key)).sort()];
  const lines: string[] = [];
  for (const key of keys) {
    const value = fields[key]?.replace(/\r/g, "") ?? "";
    if (!value.trim()) continue;
    const wrapped = value.split("\n").map((line, index) => (index === 0 ? `${key}: ${line}` : ` ${line}`));
    lines.push(...wrapped);
  }
  return encodeUtf8(`${lines.join("\n")}\n`);
}

export function validatePackageId(value: string): string | null {
  if (!value.trim()) return "請填寫套件 ID。";
  if (!/^[a-z0-9][a-z0-9.+-]*$/.test(value.trim())) return "套件 ID 只能使用小寫英數字、點、加號與連字號，且須以英數字開頭。";
  return null;
}

export function validateVersion(value: string): string | null {
  if (!value.trim()) return "請填寫版本號。";
  if (!/^[A-Za-z0-9.+:~_-]+$/.test(value.trim())) return "版本號含有不支援的字元。";
  return null;
}
