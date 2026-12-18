import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { buildDeb, ParsedDeb, parseDeb, normalizePackageControl } from "@/lib/deb/deb";
import { normalizeRootlessPath, ensureRootlessPayload, TarEntry } from "@/lib/deb/archive";
import { validatePackageId, validateVersion } from "@/lib/deb/control";

const COLORS = {
  canvas: "#F3F4EF",
  ink: "#17242B",
  muted: "#68777A",
  line: "#DDE3DD",
  white: "#FFFFFF",
  panel: "#142329",
  panelSoft: "#21343A",
  mint: "#C5F17A",
  violet: "#8775F4",
  warning: "#E8A649",
  danger: "#B94C40",
  green: "#297D62",
};

const DEFAULT_ICON_PATH = "/Library/Application Support/DebForge/PackageIcon.png";
const MAX_FILE_BYTES = 96 * 1024 * 1024;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

type PickedAsset = DocumentPicker.DocumentPickerAsset;
type WorkMode = "build" | "edit";
type Fields = {
  packageId: string;
  displayName: string;
  version: string;
  section: string;
  maintainer: string;
  depends: string;
  description: string;
  installPath: string;
  iconPath: string;
};
type BuiltOutput = { filename: string; bytes: Uint8Array };
type Notice = { text: string; kind: "success" | "error" | "info" };

const DEFAULT_FIELDS: Fields = {
  packageId: "com.example.mytweak",
  displayName: "New Tweak",
  version: "1.0.0",
  section: "Tweaks",
  maintainer: "Local Maintainer <local@debforge.invalid>",
  depends: "",
  description: "A rootless package built locally with DebForge.",
  installPath: "/Library/MobileSubstrate/DynamicLibraries",
  iconPath: DEFAULT_ICON_PATH,
};

function bytesToBase64(bytes: Uint8Array): string {
  let result = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1] : 0;
    const c = hasC ? bytes[index + 2] : 0;
    result += BASE64_ALPHABET[a >> 2];
    result += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    result += hasB ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : "=";
    result += hasC ? BASE64_ALPHABET[c & 63] : "=";
  }
  return result;
}

function base64ToBytes(value: string): Uint8Array {
  const clean = value.replace(/[^A-Za-z0-9+/=]/g, "");
  const output = new Uint8Array(Math.floor((clean.length * 3) / 4) - (clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0));
  let cursor = 0;
  for (let index = 0; index < clean.length; index += 4) {
    const a = BASE64_ALPHABET.indexOf(clean[index]);
    const b = BASE64_ALPHABET.indexOf(clean[index + 1]);
    const c = clean[index + 2] === "=" ? 0 : BASE64_ALPHABET.indexOf(clean[index + 2]);
    const d = clean[index + 3] === "=" ? 0 : BASE64_ALPHABET.indexOf(clean[index + 3]);
    if (a < 0 || b < 0) break;
    if (cursor < output.length) output[cursor++] = (a << 2) | (b >> 4);
    if (clean[index + 2] !== "=" && cursor < output.length) output[cursor++] = ((b & 15) << 4) | (c >> 2);
    if (clean[index + 3] !== "=" && cursor < output.length) output[cursor++] = ((c & 3) << 6) | d;
  }
  return output;
}

async function readPickedAsset(asset: PickedAsset): Promise<Uint8Array> {
  if (asset.size && asset.size > MAX_FILE_BYTES) throw new Error(`${asset.name} 超過 96 MB 的單檔上限。`);
  const browserFile = asset.file as File | undefined;
  if (browserFile && typeof browserFile.arrayBuffer === "function") {
    return new Uint8Array(await browserFile.arrayBuffer());
  }
  const encoded = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
  const bytes = base64ToBytes(encoded);
  if (bytes.length > MAX_FILE_BYTES) throw new Error(`${asset.name} 超過 96 MB 的單檔上限。`);
  return bytes;
}

function safeFilename(value: string): string {
  return value.replace(/[^A-Za-z0-9._+-]/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "debforge-package";
}

function imageMime(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "image/png";
}

function getRootlessIconName(path: string): string {
  const clean = path.trim().replace(/^\//, "").replace(/^\.\//, "");
  return clean.startsWith("var/jb/") ? `/${clean.slice("var/jb/".length)}` : `/${clean}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function controlToFields(parsed: ParsedDeb): Fields {
  const control = parsed.fields;
  const icon = control.Icon || "";
  const visibleIconPath = icon.startsWith("/var/jb/") ? `/${icon.slice("/var/jb/".length)}` : icon.startsWith("var/jb/") ? `/${icon.slice("var/jb/".length)}` : DEFAULT_ICON_PATH;
  return {
    packageId: control.Package || "com.example.imported",
    displayName: control.Name || control.Package || "Imported package",
    version: control.Version || "1.0.0",
    section: control.Section || "Tweaks",
    maintainer: control.Maintainer || control.Author || "",
    depends: control.Depends || "",
    description: control.Description || "",
    installPath: DEFAULT_FIELDS.installPath,
    iconPath: visibleIconPath,
  };
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  mono = false,
  multiline = false,
  keyboardType,
  helper,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
  keyboardType?: "default" | "email-address";
  helper?: string;
}) {
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#8B9692"
        autoCapitalize={mono ? "none" : "sentences"}
        autoCorrect={!mono}
        keyboardType={keyboardType}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        style={[styles.input, mono && styles.inputMono, multiline && styles.inputMultiline]}
      />
      {helper ? <Text style={styles.helperText}>{helper}</Text> : null}
    </View>
  );
}

function SectionHeading({ index, title, caption }: { index: string; title: string; caption: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionIndex}>{index}</Text>
      <View style={styles.sectionHeadingCopy}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <Text style={styles.sectionCaption}>{caption}</Text>
      </View>
    </View>
  );
}

function FileRow({ asset, onRemove }: { asset: PickedAsset; onRemove?: () => void }) {
  return (
    <View style={styles.fileRow}>
      <View style={styles.fileTypeIcon}>
        <Ionicons name="document-outline" size={18} color={COLORS.violet} />
      </View>
      <View style={styles.fileTextWrap}>
        <Text numberOfLines={1} style={styles.fileName}>{asset.name}</Text>
        <Text style={styles.fileMeta}>{formatBytes(asset.size || 0)}</Text>
      </View>
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`移除 ${asset.name}`} onPress={onRemove} style={styles.removeButton}>
          <Ionicons name="close" size={17} color={COLORS.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export default function HomeScreen() {
  const [mode, setMode] = useState<WorkMode>("build");
  const [fields, setFields] = useState<Fields>(DEFAULT_FIELDS);
  const [selectedFiles, setSelectedFiles] = useState<PickedAsset[]>([]);
  const [iconAsset, setIconAsset] = useState<PickedAsset | null>(null);
  const [iconBytes, setIconBytes] = useState<Uint8Array | null>(null);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [removeExistingIcon, setRemoveExistingIcon] = useState(false);
  const [parsedPackage, setParsedPackage] = useState<ParsedDeb | null>(null);
  const [importedName, setImportedName] = useState("");
  const [output, setOutput] = useState<BuiltOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const selectedSize = useMemo(() => selectedFiles.reduce((sum, asset) => sum + (asset.size || 0), 0), [selectedFiles]);

  function updateField(key: keyof Fields, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
    setOutput(null);
  }

  async function pickPackageFiles() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      setSelectedFiles((current) => [...current, ...result.assets].filter((asset, index, all) => all.findIndex((candidate) => candidate.uri === asset.uri) === index));
      setOutput(null);
      setNotice({ text: `已選取 ${result.assets.length} 個檔案；檔案只在本機處理。`, kind: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "無法開啟檔案選擇器。", kind: "error" });
    }
  }

  async function pickIcon() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/png", "image/jpeg", "image/webp", "image/*"],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const bytes = await readPickedAsset(asset);
      setIconAsset(asset);
      setIconBytes(bytes);
      setRemoveExistingIcon(false);
      setIconPreview(`data:${imageMime(asset.name)};base64,${bytesToBase64(bytes)}`);
      setOutput(null);
      setNotice({ text: "圖標已載入；匯出時會放入套件 payload。", kind: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "讀取圖標失敗。", kind: "error" });
    }
  }

  async function importDeb() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      if (!asset.name.toLowerCase().endsWith(".deb")) {
        setNotice({ text: "請選擇副檔名為 .deb 的 Debian 套件。", kind: "error" });
        return;
      }
      setBusy(true);
      const bytes = await readPickedAsset(asset);
      const parsed = parseDeb(bytes);
      const payload = ensureRootlessPayload(parsed.payloadEntries);
      const normalized = { ...parsed, payloadEntries: payload };
      setParsedPackage(normalized);
      setImportedName(asset.name);
      setFields(controlToFields(normalized));
      setMode("edit");
      setSelectedFiles([]);
      setIconAsset(null);
      setIconBytes(null);
      setRemoveExistingIcon(false);
      const iconPath = parsed.fields.Icon?.replace(/^\//, "").replace(/^\.\//, "");
      const rootlessIconPath = iconPath && (iconPath === "var/jb" || iconPath.startsWith("var/jb/")) ? iconPath : iconPath ? `var/jb/${iconPath}` : "";
      const iconEntry = iconPath
        ? payload.find((entry) => entry.name === iconPath || entry.name === rootlessIconPath)
        : payload.find((entry) => /(?:^|\/)(?:icon|appicon)[^/]*\.(?:png|jpe?g|webp)$/i.test(entry.name));
      if (iconEntry && /\.(?:png|jpe?g|webp)$/i.test(iconEntry.name)) {
        const ext = iconEntry.name.split(".").pop()?.toLowerCase() || "png";
        const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
        setIconPreview(`data:${mime};base64,${bytesToBase64(iconEntry.data)}`);
      } else {
        setIconPreview(null);
      }
      setNotice({ text: `已讀取 ${asset.name}。匯出時會採用 rootless payload 路徑；請檢查原有安裝腳本與二進位路徑。`, kind: "info" });
      setOutput(null);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "無法讀取此 .deb。原始檔案未被修改。", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function buildNewPackage() {
    const idError = validatePackageId(fields.packageId);
    const versionError = validateVersion(fields.version);
    if (idError || versionError) {
      setNotice({ text: idError || versionError || "欄位格式有誤。", kind: "error" });
      return;
    }
    if (!fields.displayName.trim()) {
      setNotice({ text: "請填寫套件顯示名稱。", kind: "error" });
      return;
    }
    if (selectedFiles.length === 0) {
      setNotice({ text: "請先選取至少一個要放入套件的檔案。", kind: "error" });
      return;
    }
    if (selectedSize > MAX_FILE_BYTES) {
      setNotice({ text: "選取檔案總量超過 96 MB，請減少檔案數量或改用較小的檔案。", kind: "error" });
      return;
    }

    setBusy(true);
    setOutput(null);
    try {
      const installDir = normalizeRootlessPath(fields.installPath).replace(/\/$/, "");
      const payload: TarEntry[] = [];
      const usedPaths = new Set<string>();
      let actualTotalBytes = 0;
      for (const asset of selectedFiles) {
        const name = asset.name.split(/[\\/]/).pop()?.trim();
        if (!name || name === "." || name === "..") throw new Error(`檔案名稱無效：${asset.name}`);
        const path = `${installDir}/${name}`;
        if (usedPaths.has(path)) throw new Error(`有重複的檔案名稱：${name}。請移除其中一個檔案。`);
        usedPaths.add(path);
        const data = await readPickedAsset(asset);
        actualTotalBytes += data.length;
        if (actualTotalBytes > MAX_FILE_BYTES) throw new Error("選取檔案總量超過 96 MB，請減少檔案數量或改用較小的檔案。");
        payload.push({ name: path, data, mode: 0o644, typeFlag: "0" });
      }
      let controlIcon = "";
      if (iconBytes && iconAsset) {
        const iconPath = normalizeRootlessPath(fields.iconPath);
        if (usedPaths.has(iconPath)) throw new Error("圖標路徑與已選取的套件檔案衝突，請更改圖標路徑。");
        payload.push({ name: iconPath, data: iconBytes, mode: 0o644, typeFlag: "0" });
        controlIcon = `/${iconPath}`;
      }
      const control = normalizePackageControl({
        Section: fields.section.trim() || "Tweaks",
        Maintainer: fields.maintainer.trim(),
        Depends: fields.depends.trim(),
        Description: fields.description.trim(),
        Icon: controlIcon,
      }, fields.packageId, fields.displayName, fields.version);
      const bytes = buildDeb(control, payload);
      const filename = `${safeFilename(fields.packageId)}_${safeFilename(fields.version)}_iphoneos-arm64.deb`;
      setOutput({ filename, bytes });
      setNotice({ text: `已建立 ${filename}。套件只在此裝置產生，尚未簽章或安裝。`, kind: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "建立 .deb 失敗。", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function rebuildImportedPackage() {
    if (!parsedPackage) {
      setNotice({ text: "請先匯入一個 .deb 套件。", kind: "error" });
      return;
    }
    const idError = validatePackageId(fields.packageId);
    const versionError = validateVersion(fields.version);
    if (idError || versionError || !fields.displayName.trim()) {
      setNotice({ text: idError || versionError || "請填寫套件顯示名稱。", kind: "error" });
      return;
    }
    setBusy(true);
    setOutput(null);
    try {
      let payload = ensureRootlessPayload(parsedPackage.payloadEntries);
      const initialIconPath = controlToFields(parsedPackage).iconPath;
      const iconChanged = fields.iconPath.trim() !== initialIconPath;
      let controlIcon = parsedPackage.fields.Icon || "";
      if (removeExistingIcon) {
        const oldIconPath = parsedPackage.fields.Icon?.trim() || "";
        if (oldIconPath && !/^https?:\/\//i.test(oldIconPath)) {
          const cleanOldPath = oldIconPath.replace(/^\//, "").replace(/^\.\//, "");
          const rootlessOldPath = cleanOldPath.startsWith("var/jb/") ? cleanOldPath : `var/jb/${cleanOldPath}`;
          payload = payload.filter((entry) => entry.name !== rootlessOldPath);
        }
        controlIcon = "";
      } else if (iconChanged) {
        controlIcon = fields.iconPath.trim()
          ? /^https?:\/\//i.test(fields.iconPath.trim())
            ? fields.iconPath.trim()
            : `/${normalizeRootlessPath(fields.iconPath)}`
          : "";
      }
      const updatedFields = normalizePackageControl({
        ...parsedPackage.fields,
        Name: fields.displayName.trim(),
        Section: fields.section.trim(),
        Maintainer: fields.maintainer.trim(),
        Depends: fields.depends.trim(),
        Description: fields.description.trim(),
        Icon: controlIcon,
      }, fields.packageId, fields.displayName, fields.version);
      if (iconBytes && iconAsset) {
        const iconPath = normalizeRootlessPath(fields.iconPath);
        payload = payload.filter((entry) => entry.name !== iconPath);
        payload.push({ name: iconPath, data: iconBytes, mode: 0o644, typeFlag: "0" });
        updatedFields.Icon = `/${iconPath}`;
      }
      const bytes = buildDeb(updatedFields, payload, parsedPackage.controlEntries);
      const filename = `${safeFilename(fields.packageId)}_${safeFilename(fields.version)}_iphoneos-arm64.deb`;
      setOutput({ filename, bytes });
      setNotice({ text: `已重建 ${filename}。原始 maintainer scripts 與二進位內容未改寫，請確認它們符合 rootless 環境。`, kind: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "重建 .deb 失敗。", kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function exportOutput() {
    if (!output) return;
    try {
      if (Platform.OS === "web") {
        const blob = new Blob([output.bytes as unknown as BlobPart], { type: "application/vnd.debian.binary-package" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = output.filename;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setNotice({ text: `已將 ${output.filename} 下載到瀏覽器。`, kind: "success" });
        return;
      }
      const directory = FileSystem.cacheDirectory;
      if (!directory) throw new Error("無法存取暫存目錄。");
      const uri = `${directory}${output.filename}`;
      await FileSystem.writeAsStringAsync(uri, bytesToBase64(output.bytes), { encoding: FileSystem.EncodingType.Base64 });
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error("此裝置沒有可用的分享方式；請稍後重試。");
      await Sharing.shareAsync(uri, { mimeType: "application/vnd.debian.binary-package", dialogTitle: "匯出 Debian 套件" });
      setNotice({ text: `已準備好 ${output.filename}，可從分享面板存入「檔案」。`, kind: "success" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "匯出失敗。";
      setNotice({ text: message, kind: "error" });
      if (Platform.OS !== "web") Alert.alert("無法匯出", message);
    }
  }

  function removeFile(uri: string) {
    setSelectedFiles((current) => current.filter((asset) => asset.uri !== uri));
    setOutput(null);
  }

  function clearImportedPackage() {
    setParsedPackage(null);
    setImportedName("");
    setIconAsset(null);
    setIconBytes(null);
    setIconPreview(null);
    setRemoveExistingIcon(false);
    setFields(DEFAULT_FIELDS);
    setOutput(null);
    setNotice({ text: "已清除匯入的套件。", kind: "info" });
  }

  const isEdit = mode === "edit";

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.page}>
          <View style={styles.topBar}>
            <View style={styles.brandLockup}>
              <View style={styles.brandMark}><Ionicons name="cube" size={20} color={COLORS.mint} /></View>
              <View>
                <Text style={styles.brandName}>DEBFORGE</Text>
                <Text style={styles.brandSub}>LOCAL PACKAGE STUDIO</Text>
              </View>
            </View>
            <View style={styles.localBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.localBadgeText}>本機處理</Text>
            </View>
          </View>

          <View style={styles.hero}>
            <Text style={styles.eyebrow}>ROOTLESS · IPHONEOS-ARM64</Text>
            <Text style={styles.heroTitle}>把檔案，封成{ "\n" }可安裝的套件。</Text>
            <Text style={styles.heroBody}>建立或整理 Debian 套件。檔案留在你的裝置，不經伺服器上傳。</Text>
            <View style={styles.heroFooter}>
              <View style={styles.heroStat}><Text style={styles.heroStatValue}>01</Text><Text style={styles.heroStatLabel}>選擇流程</Text></View>
              <View style={styles.heroDivider} />
              <View style={styles.heroStat}><Text style={styles.heroStatValue}>100%</Text><Text style={styles.heroStatLabel}>本機處理</Text></View>
              <View style={styles.heroFormat}><Text style={styles.heroFormatText}>.deb</Text></View>
            </View>
            <View pointerEvents="none" style={styles.heroOrbOne} />
            <View pointerEvents="none" style={styles.heroOrbTwo} />
          </View>

          <View style={styles.modeSwitch}>
            <Pressable accessibilityRole="button" onPress={() => { setMode("build"); setOutput(null); setNotice(null); }} style={[styles.modeOption, !isEdit && styles.modeOptionActive]}>
              <Ionicons name="add-circle-outline" size={17} color={!isEdit ? COLORS.ink : COLORS.muted} />
              <Text style={[styles.modeText, !isEdit && styles.modeTextActive]}>新建套件</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => { setMode("edit"); setOutput(null); setNotice(null); }} style={[styles.modeOption, isEdit && styles.modeOptionActive]}>
              <Ionicons name="create-outline" size={17} color={isEdit ? COLORS.ink : COLORS.muted} />
              <Text style={[styles.modeText, isEdit && styles.modeTextActive]}>編輯 .deb</Text>
            </Pressable>
          </View>

          {isEdit ? (
            <View style={styles.importCard}>
              <View style={styles.importCopy}>
                <View style={styles.importIcon}><Ionicons name="archive-outline" size={21} color={COLORS.violet} /></View>
                <View style={styles.importTextWrap}>
                  <Text style={styles.importTitle}>{parsedPackage ? "套件已載入" : "匯入既有套件"}</Text>
                  <Text numberOfLines={1} style={styles.importCaption}>{parsedPackage ? importedName : "選取要修改的 .deb 檔案"}</Text>
                </View>
              </View>
              <Pressable accessibilityRole="button" onPress={parsedPackage ? clearImportedPackage : importDeb} style={styles.outlineButton}>
                <Text style={styles.outlineButtonText}>{parsedPackage ? "清除" : "選取 .deb"}</Text>
                {!parsedPackage ? <Ionicons name="arrow-up-outline" size={15} color={COLORS.ink} /> : null}
              </Pressable>
            </View>
          ) : null}

          {notice ? (
            <View style={[styles.notice, notice.kind === "error" && styles.noticeError, notice.kind === "success" && styles.noticeSuccess]}>
              <Ionicons name={notice.kind === "error" ? "alert-circle" : notice.kind === "success" ? "checkmark-circle" : "information-circle"} size={18} color={notice.kind === "error" ? COLORS.danger : notice.kind === "success" ? COLORS.green : COLORS.violet} />
              <Text style={styles.noticeText}>{notice.text}</Text>
              <Pressable onPress={() => setNotice(null)} hitSlop={8}><Ionicons name="close" size={17} color={COLORS.muted} /></Pressable>
            </View>
          ) : null}

          {!isEdit || parsedPackage ? (
            <>
              <SectionHeading index="01" title="套件資訊" caption="識別資料與版本欄位" />
              <View style={styles.formCard}>
                <Field label="套件顯示名稱" value={fields.displayName} onChangeText={(value) => updateField("displayName", value)} placeholder="My Tweak" />
                <View style={styles.twoColumns}>
                  <View style={styles.column}><Field label="套件 ID" value={fields.packageId} onChangeText={(value) => updateField("packageId", value)} placeholder="com.example.tweak" mono /></View>
                  <View style={styles.column}><Field label="版本" value={fields.version} onChangeText={(value) => updateField("version", value)} placeholder="1.0.0" mono /></View>
                </View>
                <View style={styles.twoColumns}>
                  <View style={styles.column}><Field label="Section" value={fields.section} onChangeText={(value) => updateField("section", value)} placeholder="Tweaks" /></View>
                  <View style={styles.column}><Field label="Depends（選填）" value={fields.depends} onChangeText={(value) => updateField("depends", value)} placeholder="firmware (>= 15.0)" mono /></View>
                </View>
                <Field label="Maintainer" value={fields.maintainer} onChangeText={(value) => updateField("maintainer", value)} placeholder="Name <email@example.com>" />
                <Field label="Description" value={fields.description} onChangeText={(value) => updateField("description", value)} placeholder="套件簡介" multiline />
                <View style={styles.architectureRow}>
                  <View style={styles.architectureIcon}><Ionicons name="hardware-chip-outline" size={17} color={COLORS.mint} /></View>
                  <View style={styles.architectureCopy}><Text style={styles.architectureTitle}>Dopamine / Rootless</Text><Text style={styles.architectureSub}>架構與路徑前綴會自動設定</Text></View>
                  <Text style={styles.architectureValue}>iphoneos-arm64</Text>
                </View>
              </View>

              {!isEdit ? (
                <>
                  <SectionHeading index="02" title="加入檔案" caption="選取要封裝進 payload 的內容" />
                  <View style={styles.formCard}>
                    <Field label="安裝目錄" value={fields.installPath} onChangeText={(value) => updateField("installPath", value)} mono helper="請填 /var/jb 下的目錄；可直接輸入 /var/jb/ 開頭，系統會避免重複加前綴。" />
                    <Pressable accessibilityRole="button" onPress={pickPackageFiles} style={styles.dropzone}>
                      <View style={styles.dropIcon}><Ionicons name="cloud-upload-outline" size={22} color={COLORS.violet} /></View>
                      <Text style={styles.dropTitle}>選取檔案</Text>
                      <Text style={styles.dropSub}>可多選；不會上傳至網路</Text>
                    </Pressable>
                    {selectedFiles.length > 0 ? (
                      <View style={styles.fileList}>
                        {selectedFiles.map((asset) => <FileRow key={asset.uri} asset={asset} onRemove={() => removeFile(asset.uri)} />)}
                        <View style={styles.fileSummary}><Text style={styles.fileSummaryText}>{selectedFiles.length} 個檔案</Text><Text style={styles.fileSummaryText}>{formatBytes(selectedSize)}</Text></View>
                      </View>
                    ) : null}
                  </View>
                </>
              ) : null}

              <SectionHeading index={isEdit ? "02" : "03"} title="套件圖標" caption="選擇圖標並設定套件內路徑" />
              <View style={styles.iconCard}>
                <View style={styles.iconPreviewBox}>
                  {iconPreview ? <Image source={{ uri: iconPreview }} style={styles.iconPreviewImage} resizeMode="cover" /> : <Ionicons name="image-outline" size={25} color={COLORS.violet} />}
                </View>
                <View style={styles.iconCopy}>
                  <Text style={styles.iconTitle}>{iconAsset?.name || (iconPreview ? "已載入套件圖標" : "尚未選擇圖標")}</Text>
                  <Text style={styles.iconSubtitle}>{iconAsset ? "匯出時會加入 payload" : "PNG / JPG / WebP；可選"}</Text>
                </View>
                <Pressable accessibilityRole="button" onPress={pickIcon} style={styles.iconChooseButton}><Text style={styles.iconChooseText}>{iconAsset ? "更換" : "選擇"}</Text></Pressable>
                {iconPreview ? <Pressable accessibilityRole="button" accessibilityLabel="移除套件圖標" onPress={() => { setIconAsset(null); setIconBytes(null); setIconPreview(null); setRemoveExistingIcon(Boolean(parsedPackage)); setOutput(null); }} style={styles.iconRemove}><Ionicons name="close-circle" size={18} color={COLORS.muted} /></Pressable> : null}
                <View style={styles.iconPathField}>
                  <Field label="套件內圖標路徑 / Icon 欄位" value={fields.iconPath} onChangeText={(value) => updateField("iconPath", value)} mono helper="匯出時會寫入 Icon 欄位；若選取圖檔，也會以此路徑加入 payload。" />
                </View>
              </View>

              {isEdit && parsedPackage ? (
                <View style={styles.cautionCard}>
                  <Ionicons name="warning-outline" size={19} color={COLORS.warning} />
                  <Text style={styles.cautionText}>重新封裝會把 payload 路徑改為 /var/jb 前綴，但不會改寫 maintainer scripts 或二進位中的絕對路徑。請檢查原套件是否真的支援 rootless。</Text>
                </View>
              ) : null}

              <View style={styles.buildCard}>
                <View style={styles.buildCardTop}>
                  <View><Text style={styles.buildLabel}>{isEdit ? "REPACK PACKAGE" : "BUILD PACKAGE"}</Text><Text style={styles.buildTitle}>{isEdit ? "套用修改並封裝" : "準備 rootless 套件"}</Text></View>
                  <View style={styles.buildBadge}><Ionicons name="shield-checkmark-outline" size={16} color={COLORS.mint} /><Text style={styles.buildBadgeText}>本機執行</Text></View>
                </View>
                <Text style={styles.buildCaption}>輸出採 Debian ar + gzip tar 格式，目標架構為 iphoneos-arm64。</Text>
                <Pressable accessibilityRole="button" disabled={busy || (isEdit && !parsedPackage)} onPress={isEdit ? rebuildImportedPackage : buildNewPackage} style={[styles.primaryButton, (busy || (isEdit && !parsedPackage)) && styles.primaryButtonDisabled]}>
                  {busy ? <ActivityIndicator color={COLORS.ink} size="small" /> : <Ionicons name="construct-outline" size={19} color={COLORS.ink} />}
                  <Text style={styles.primaryButtonText}>{busy ? "處理中…" : isEdit ? "重建 .deb" : "建立 .deb"}</Text>
                  {!busy ? <Ionicons name="arrow-forward" size={18} color={COLORS.ink} /> : null}
                </Pressable>
              </View>

              {output ? (
                <View style={styles.outputCard}>
                  <View style={styles.outputIcon}><Ionicons name="checkmark-done" size={21} color={COLORS.white} /></View>
                  <View style={styles.outputCopy}><Text style={styles.outputTitle}>封裝完成</Text><Text numberOfLines={1} style={styles.outputName}>{output.filename}</Text><Text style={styles.outputMeta}>{formatBytes(output.bytes.length)} · 未簽章</Text></View>
                  <Pressable accessibilityRole="button" accessibilityLabel="匯出 Debian 套件" onPress={exportOutput} style={styles.exportButton}><Ionicons name={Platform.OS === "web" ? "download-outline" : "share-outline"} size={18} color={COLORS.ink} /></Pressable>
                </View>
              ) : null}
            </>
          ) : (
            <View style={styles.editEmpty}>
              <View style={styles.emptyIcon}><Ionicons name="documents-outline" size={29} color={COLORS.violet} /></View>
              <Text style={styles.emptyTitle}>先載入一個 .deb</Text>
              <Text style={styles.emptyBody}>解析控制欄位與套件檔案後，就能修改名稱、版本與圖標，再重新匯出。</Text>
              <Pressable accessibilityRole="button" onPress={importDeb} style={styles.emptyButton}><Ionicons name="folder-open-outline" size={17} color={COLORS.ink} /><Text style={styles.emptyButtonText}>選取 .deb 檔案</Text></Pressable>
              <Text style={styles.emptyFootnote}>支援 gzip / 未壓縮 tar；不支援 xz 或 zstd 壓縮。</Text>
            </View>
          )}

          <View style={styles.footerNote}>
            <Ionicons name="lock-closed-outline" size={14} color={COLORS.muted} />
            <Text style={styles.footerText}>檔案只在本機暫存與處理。DebForge 不會簽署、安裝或驗證套件內容。</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.canvas },
  scrollContent: { paddingHorizontal: 18, paddingBottom: 40 },
  page: { width: "100%", maxWidth: 720, alignSelf: "center" },
  topBar: { height: 70, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandLockup: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 38, height: 38, borderRadius: 13, backgroundColor: COLORS.ink, alignItems: "center", justifyContent: "center" },
  brandName: { color: COLORS.ink, fontSize: 13, fontWeight: "900", letterSpacing: 1.7 },
  brandSub: { marginTop: 2, color: COLORS.muted, fontSize: 8, fontWeight: "700", letterSpacing: 1.35 },
  localBadge: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 999, backgroundColor: "#E6EBE3" },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.green },
  localBadgeText: { color: COLORS.ink, fontSize: 11, fontWeight: "700" },
  hero: { overflow: "hidden", position: "relative", marginTop: 4, padding: 22, paddingTop: 24, minHeight: 238, borderRadius: 24, backgroundColor: COLORS.panel },
  eyebrow: { color: COLORS.mint, fontSize: 9, fontWeight: "800", letterSpacing: 1.9 },
  heroTitle: { marginTop: 14, color: COLORS.white, fontSize: 29, fontWeight: "800", lineHeight: 37, letterSpacing: -0.7 },
  heroBody: { marginTop: 9, maxWidth: 420, color: "#B4C1C0", fontSize: 13, lineHeight: 20 },
  heroFooter: { flexDirection: "row", alignItems: "center", marginTop: 22, gap: 13 },
  heroStat: { gap: 2 },
  heroStatValue: { color: COLORS.white, fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  heroStatLabel: { color: "#829392", fontSize: 9, fontWeight: "600" },
  heroDivider: { height: 28, width: 1, backgroundColor: "#405052" },
  heroFormat: { marginLeft: "auto", paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: "#465758", borderRadius: 9 },
  heroFormatText: { color: COLORS.mint, fontSize: 12, fontWeight: "800", fontFamily: Platform.OS === "web" ? "monospace" : undefined },
  heroOrbOne: { position: "absolute", width: 148, height: 148, borderRadius: 100, right: -60, top: -54, borderWidth: 1, borderColor: "#3C5051", opacity: 0.7 },
  heroOrbTwo: { position: "absolute", width: 92, height: 92, borderRadius: 60, right: 2, top: -26, borderWidth: 1, borderColor: "#53665E", opacity: 0.5 },
  modeSwitch: { flexDirection: "row", gap: 5, marginTop: 20, padding: 5, borderRadius: 15, backgroundColor: "#E7EAE4" },
  modeOption: { minHeight: 43, flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderRadius: 11 },
  modeOptionActive: { backgroundColor: COLORS.white, shadowColor: "#142329", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  modeText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
  modeTextActive: { color: COLORS.ink, fontWeight: "800" },
  importCard: { marginTop: 13, padding: 13, borderRadius: 17, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  importCopy: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  importIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#F0EEFE", alignItems: "center", justifyContent: "center" },
  importTextWrap: { flex: 1 },
  importTitle: { color: COLORS.ink, fontSize: 13, fontWeight: "800" },
  importCaption: { marginTop: 3, color: COLORS.muted, fontSize: 11 },
  outlineButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: COLORS.line },
  outlineButtonText: { color: COLORS.ink, fontSize: 11, fontWeight: "800" },
  notice: { marginTop: 13, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 13, backgroundColor: "#EEEAFE", flexDirection: "row", alignItems: "center", gap: 8 },
  noticeError: { backgroundColor: "#FBE8E4" },
  noticeSuccess: { backgroundColor: "#E5F2E9" },
  noticeText: { flex: 1, color: COLORS.ink, fontSize: 11, lineHeight: 17 },
  sectionHeading: { marginTop: 25, marginBottom: 11, flexDirection: "row", alignItems: "flex-start", gap: 11 },
  sectionIndex: { width: 28, paddingTop: 1, color: COLORS.violet, fontSize: 11, fontWeight: "900", letterSpacing: 0.7, fontFamily: Platform.OS === "web" ? "monospace" : undefined },
  sectionHeadingCopy: { flex: 1 },
  sectionTitle: { color: COLORS.ink, fontSize: 17, fontWeight: "800", letterSpacing: -0.2 },
  sectionCaption: { marginTop: 3, color: COLORS.muted, fontSize: 11 },
  formCard: { padding: 16, borderRadius: 19, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line },
  fieldWrap: { marginBottom: 13 },
  fieldLabel: { marginBottom: 6, color: COLORS.ink, fontSize: 11, fontWeight: "700" },
  input: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 11, borderWidth: 1, borderColor: COLORS.line, backgroundColor: "#FBFCFA", color: COLORS.ink, fontSize: 13 },
  inputMono: { fontFamily: Platform.OS === "web" ? "ui-monospace, SFMono-Regular, Menlo, monospace" : "monospace", fontSize: 12 },
  inputMultiline: { minHeight: 76, paddingTop: 11 },
  helperText: { marginTop: 5, color: COLORS.muted, fontSize: 10, lineHeight: 15 },
  twoColumns: { flexDirection: "row", gap: 10 },
  column: { flex: 1, minWidth: 0 },
  architectureRow: { flexDirection: "row", alignItems: "center", padding: 11, borderRadius: 13, backgroundColor: COLORS.panel, gap: 9 },
  architectureIcon: { width: 31, height: 31, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.panelSoft },
  architectureCopy: { flex: 1 },
  architectureTitle: { color: COLORS.white, fontSize: 11, fontWeight: "800" },
  architectureSub: { marginTop: 3, color: "#A0B0AE", fontSize: 9 },
  architectureValue: { color: COLORS.mint, fontSize: 9, fontWeight: "800", fontFamily: Platform.OS === "web" ? "monospace" : undefined },
  dropzone: { marginTop: 4, paddingVertical: 20, paddingHorizontal: 12, alignItems: "center", borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: "#B9B2F7", backgroundColor: "#F8F7FF" },
  dropIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: "#EBE8FF", alignItems: "center", justifyContent: "center" },
  dropTitle: { marginTop: 8, color: COLORS.ink, fontSize: 13, fontWeight: "800" },
  dropSub: { marginTop: 4, color: COLORS.muted, fontSize: 10 },
  fileList: { marginTop: 10 },
  fileRow: { minHeight: 55, flexDirection: "row", alignItems: "center", paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: "#EEF0EC", gap: 10 },
  fileTypeIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: "#F0EEFE", alignItems: "center", justifyContent: "center" },
  fileTextWrap: { flex: 1 },
  fileName: { color: COLORS.ink, fontSize: 11, fontWeight: "700" },
  fileMeta: { marginTop: 3, color: COLORS.muted, fontSize: 9 },
  removeButton: { width: 31, height: 31, alignItems: "center", justifyContent: "center" },
  fileSummary: { paddingTop: 10, flexDirection: "row", justifyContent: "space-between" },
  fileSummaryText: { color: COLORS.muted, fontSize: 10, fontWeight: "700" },
  iconCard: { padding: 14, borderRadius: 18, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, flexDirection: "row", alignItems: "center", gap: 11, flexWrap: "wrap" },
  iconPreviewBox: { width: 48, height: 48, borderRadius: 14, backgroundColor: "#F0EEFE", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  iconPreviewImage: { width: "100%", height: "100%" },
  iconCopy: { flex: 1, minWidth: 120 },
  iconTitle: { color: COLORS.ink, fontSize: 11, fontWeight: "800" },
  iconSubtitle: { marginTop: 4, color: COLORS.muted, fontSize: 9 },
  iconChooseButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, backgroundColor: "#EFEDFF" },
  iconChooseText: { color: COLORS.violet, fontSize: 10, fontWeight: "900" },
  iconRemove: { padding: 2 },
  iconPathField: { width: "100%", marginTop: 3 },
  cautionCard: { marginTop: 14, padding: 12, borderRadius: 13, backgroundColor: "#FFF5E6", flexDirection: "row", alignItems: "flex-start", gap: 8 },
  cautionText: { flex: 1, color: "#785922", fontSize: 10, lineHeight: 16 },
  buildCard: { marginTop: 21, padding: 16, borderRadius: 20, backgroundColor: COLORS.panel },
  buildCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  buildLabel: { color: COLORS.mint, fontSize: 8, fontWeight: "900", letterSpacing: 1.6 },
  buildTitle: { marginTop: 5, color: COLORS.white, fontSize: 17, fontWeight: "800" },
  buildBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 99, backgroundColor: "#24373C" },
  buildBadgeText: { color: COLORS.mint, fontSize: 9, fontWeight: "700" },
  buildCaption: { marginTop: 9, marginBottom: 14, color: "#AFBEBC", fontSize: 10, lineHeight: 16 },
  primaryButton: { minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, borderRadius: 13, backgroundColor: COLORS.mint },
  primaryButtonDisabled: { opacity: 0.45 },
  primaryButtonText: { color: COLORS.ink, fontSize: 13, fontWeight: "900" },
  outputCard: { marginTop: 13, padding: 13, borderRadius: 16, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, flexDirection: "row", alignItems: "center", gap: 10 },
  outputIcon: { width: 39, height: 39, borderRadius: 13, backgroundColor: COLORS.green, alignItems: "center", justifyContent: "center" },
  outputCopy: { flex: 1 },
  outputTitle: { color: COLORS.ink, fontSize: 12, fontWeight: "900" },
  outputName: { marginTop: 3, color: COLORS.muted, fontSize: 10, fontFamily: Platform.OS === "web" ? "monospace" : undefined },
  outputMeta: { marginTop: 3, color: COLORS.muted, fontSize: 9 },
  exportButton: { width: 38, height: 38, borderRadius: 12, backgroundColor: COLORS.mint, alignItems: "center", justifyContent: "center" },
  editEmpty: { marginTop: 16, padding: 23, alignItems: "center", borderRadius: 20, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line },
  emptyIcon: { width: 54, height: 54, borderRadius: 18, backgroundColor: "#EFEDFF", alignItems: "center", justifyContent: "center" },
  emptyTitle: { marginTop: 15, color: COLORS.ink, fontSize: 17, fontWeight: "900" },
  emptyBody: { maxWidth: 300, marginTop: 7, color: COLORS.muted, fontSize: 11, textAlign: "center", lineHeight: 18 },
  emptyButton: { marginTop: 17, minHeight: 44, paddingHorizontal: 15, borderRadius: 12, backgroundColor: COLORS.mint, flexDirection: "row", alignItems: "center", gap: 8 },
  emptyButtonText: { color: COLORS.ink, fontSize: 11, fontWeight: "900" },
  emptyFootnote: { marginTop: 14, color: COLORS.muted, fontSize: 9, textAlign: "center" },
  footerNote: { marginTop: 20, paddingTop: 13, borderTopWidth: 1, borderTopColor: COLORS.line, flexDirection: "row", alignItems: "flex-start", gap: 7 },
  footerText: { flex: 1, color: COLORS.muted, fontSize: 9, lineHeight: 14 },
});
