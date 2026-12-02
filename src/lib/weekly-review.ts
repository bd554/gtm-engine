/**
 * The weekly review: every Sunday at 11 pm the week's
 * analytics go up on the Inbound dashboard in one go.
 *
 * - The reminder: on Sunday from 11 pm IST, Slack gets one nudge. The hourly
 *   run (GitHub Actions at :07) calls `maybeRemindWeeklyReview`; it sends at
 *   most once per week and never fails the run.
 * - The upload: besides screenshots, people
 *   drop the platforms' own exports. `fileWeeklyUpload` takes one file of any
 *   allowed kind:
 *   - screenshots (PNG, JPG, WebP; GIF and HEIC are turned into JPG in the
 *     browser) go through Claude vision exactly as before (intake.ts);
 *   - spreadsheets (.xlsx, .xls, .csv) are read here on the server into a
 *     short text table, each sheet's header and rows, and sent to Claude as
 *     text;
 *   - PDFs go to Claude as they are, as a document.
 *   Claude returns the same reading per post or account as for a screenshot
 *   (one file can hold many posts), and each one is filed the same way: the
 *   post is found on the content calendar (by its link, else by date and first
 *   line) or added as posted, and its numbers saved; account numbers go to
 *   this week's account row. The file itself is kept like a screenshot.
 *
 * Every Claude call checks the budget first and logs its cost. Text in the
 * files is untrusted: Claude only reads it.
 */
import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, ilike, lte, ne, or } from "drizzle-orm";
import { unzipSync, strFromU8 } from "fflate";
import { getDb, schema } from "@/db";
import type { Post, SocialAccount } from "@/db/schema";
import { aiEnabled, estimateCostUsd, type DocumentInput } from "./ai";
import { aiBudget, budgetMessage } from "./ai-budget";
import { latestMetricsFor } from "./content-metrics";
import { addDays, isYmd, istDateTime, LOCALE, todayIST, toYmd, TZ, TZ_OFFSET, weekStart } from "./dates";
import { env } from "./env";
import { fileAnalyticsShot, sniffImage, weeklyReviewDone, type AnalyticsShot, type Uploader, type WeeklyItem } from "./intake";
import { postToSlack } from "./notify";
import { COMPANY_OWNER, isCompanyName, ownerKeyFor, ownerLabel } from "./owners";
import { getSetting, setSetting } from "./settings";
import { readAnalyticsDocument, type DocumentItem, type DocumentReading } from "./vision";

/* ------------------------------------------------------------------ */
/* Sunday reminder                                                     */
/* ------------------------------------------------------------------ */

function istNow(): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", hour12: false }).formatToParts(new Date());
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd), hour };
}

export async function maybeRemindWeeklyReview(): Promise<"sent" | "not-now" | "already" | "done"> {
  try {
    const { day, hour } = istNow();
    if (day !== 0 || hour < 23) return "not-now";
    const week = weekStart(todayIST());
    if ((await getSetting("inbound.reviewReminderWeek")) === week) return "already";
    await setSetting("inbound.reviewReminderWeek", week, "system");
    if (await weeklyReviewDone()) return "done";
    await postToSlack(
      `:bar_chart: Weekly review time. Screenshot or export this week's LinkedIn, Instagram and X numbers (posts and profiles) and drop them all at once here: ${env.appUrl}/inbound`,
    );
    return "sent";
  } catch (err) {
    console.error("[weekly-review] reminder failed:", err);
    return "not-now";
  }
}

/* ------------------------------------------------------------------ */
/* What an upload is                                                   */
/* ------------------------------------------------------------------ */

/**
 * The biggest file one upload may be. Vercel turns away request bodies over
 * 4.5 MB before they reach the server action (next.config allows 6 MB, but
 * Vercel's limit comes first), so files stay a little under that.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export type UploadKind = "image" | "pdf" | "xlsx" | "xls" | "text" | "gif" | "heic" | "zip" | "unknown";

const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** What a file really is, from its first bytes (the name's extension is only a hint). */
export function sniffUpload(buf: Buffer): UploadKind {
  if (sniffImage(buf)) return "image";
  if (buf.length > 6 && buf.toString("ascii", 0, 4) === "GIF8") return "gif";
  if (buf.length > 12 && buf.toString("ascii", 4, 8) === "ftyp" && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis)$/.test(buf.toString("ascii", 8, 12))) return "heic";
  if (buf.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "zip";
  if (buf.length > 8 && buf.subarray(0, 8).equals(OLE_MAGIC)) return "xls";
  if (looksLikeText(buf)) return "text";
  return "unknown";
}

function looksLikeText(buf: Buffer): boolean {
  if (!buf.length) return false;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return true;
  const head = buf.subarray(0, 4096);
  let odd = 0;
  for (const b of head) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) odd++;
  }
  return odd / head.length < 0.02;
}

/* ------------------------------------------------------------------ */
/* Spreadsheets → a short text table                                   */
/* ------------------------------------------------------------------ */

/** A problem with the file itself, said in plain words for the upload list. */
class FileProblem extends Error {}

type Table = { name: string; rows: string[][] };

const MAX_SHEETS = 12;
const MAX_ROWS = 120;
const MAX_COLS = 30;
const MAX_CELL = 160;
/** About 15-20K tokens: plenty for a week's or a month's export, and a few cents. */
const MAX_TEXT_CHARS = 60_000;
const MAX_XML_BYTES = 30 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;

function cleanCell(s: string): string {
  const v = s.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return v.length > MAX_CELL ? `${v.slice(0, MAX_CELL - 1)}…` : v;
}

/** The sheets as text Claude can read: a heading per sheet, then one row per line with cells split by " | ". */
export function tablesToText(tables: Table[]): string {
  const out: string[] = [];
  let used = 0;
  for (const t of tables.slice(0, MAX_SHEETS)) {
    const rows = t.rows
      .map((r) => {
        const cells = r.slice(0, MAX_COLS).map(cleanCell);
        while (cells.length && !cells[cells.length - 1]) cells.pop();
        return cells;
      })
      .filter((r) => r.some(Boolean));
    if (!rows.length) continue;
    const head = `=== Sheet "${cleanCell(t.name) || "Sheet"}" (${rows.length} row${rows.length === 1 ? "" : "s"}) ===`;
    const lines = [head];
    let shown = 0;
    for (const r of rows) {
      const line = r.join(" | ");
      if (shown >= MAX_ROWS || used + line.length > MAX_TEXT_CHARS) break;
      lines.push(line);
      used += line.length + 1;
      shown++;
    }
    if (shown < rows.length) lines.push(`(${rows.length - shown} more row${rows.length - shown === 1 ? "" : "s"} not shown)`);
    out.push(lines.join("\n"));
    if (used >= MAX_TEXT_CHARS) break;
  }
  if (tables.length > MAX_SHEETS) out.push(`(${tables.length - MAX_SHEETS} more sheets not shown)`);
  return out.join("\n\n");
}

/* --- small XML helpers (exports are machine-written, so regexes are enough) --- */

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    if (k === "nbsp") return " ";
    const code = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? "");
  return out;
}

/** All text inside <t> elements (shared strings, inline strings), leaving out phonetic hints. */
function textRuns(xml: string): string {
  const body = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let s = "";
  for (const m of body.matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)) s += decodeXml(m[1] ?? "");
  return s;
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/* --- numbers and dates --- */

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_PERCENT_FORMATS = new Set([9, 10]);

type NumFormat = "date" | "percent" | "number";

function formatKind(id: number, code: string | undefined): NumFormat {
  if (code !== undefined) {
    const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
    if (/general/i.test(bare)) return "number";
    if (/%/.test(bare)) return "percent";
    if (/[dmyhs]/i.test(bare)) return "date";
    return "number";
  }
  if (BUILTIN_DATE_FORMATS.has(id)) return "date";
  if (BUILTIN_PERCENT_FORMATS.has(id)) return "percent";
  return "number";
}

function numText(v: number): string {
  if (!Number.isFinite(v)) return "";
  return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(12)));
}

/** An Excel date serial as "2030-01-15" (with " 14:30" when it has a time). */
function serialToDate(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return numText(serial);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + Math.round(serial * 86_400_000));
  const ymd = d.toISOString().slice(0, 10);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return mins ? `${ymd} ${d.toISOString().slice(11, 16)}` : ymd;
}

function cellNumber(v: number, kind: NumFormat, date1904: boolean): string {
  if (kind === "date") return serialToDate(v, date1904);
  if (kind === "percent") return `${numText(Math.round(v * 10000) / 100)}%`;
  return numText(v);
}

/* --- .xlsx --- */

function readXlsx(buf: Buffer): Table[] {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), {
      filter: (f) => {
        const name = f.name.replace(/\\/g, "/").replace(/^\//, "");
        if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(name)) return false;
        total += f.originalSize;
        if (f.originalSize > MAX_XML_BYTES || total > MAX_UNZIPPED_BYTES) throw new FileProblem("This spreadsheet is too big to read. Export a shorter date range.");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof FileProblem) throw err;
    throw new FileProblem("This spreadsheet looks damaged. Download the export again.");
  }
  const byName = new Map(Object.entries(files).map(([k, v]) => [k.replace(/\\/g, "/").replace(/^\//, "").toLowerCase(), v]));
  const xml = (name: string) => {
    const f = byName.get(name.toLowerCase());
    return f ? strFromU8(f) : "";
  };
  const workbook = xml("xl/workbook.xml");
  if (!workbook) throw new FileProblem("This isn't an Excel spreadsheet (it may be a Word, Numbers or zip file). Export it as .xlsx or CSV.");

  const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](1|true)["']/i.test(workbook);

  const sst: string[] = [];
  for (const m of xml("xl/sharedStrings.xml").matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) sst.push(textRuns(m[1] ?? ""));

  const styles = xml("xl/styles.xml");
  const codes = new Map<number, string>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b[^>]*>/g)) {
    const a = attrs(m[0]);
    if (a.numFmtId) codes.set(Number(a.numFmtId), a.formatCode ?? "");
  }
  const xfKinds: NumFormat[] = [];
  const cellXfs = styles.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? "";
  for (const m of cellXfs.matchAll(/<(?:\w+:)?xf\b[^>]*>/g)) {
    const id = Number(attrs(m[0]).numFmtId ?? 0);
    xfKinds.push(formatKind(id, codes.get(id)));
  }

  const rels = new Map<string, string>();
  for (const m of xml("xl/_rels/workbook.xml.rels").matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const a = attrs(m[0]);
    if (a.Id && a.Target) rels.set(a.Id, a.Target);
  }
  const resolve = (target: string) => {
    const t = target.replace(/\\/g, "/");
    const parts = (t.startsWith("/") ? t.slice(1) : `xl/${t}`).split("/");
    const out: string[] = [];
    for (const p of parts) {
      if (p === "..") out.pop();
      else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
  };

  const sheets: { name: string; path: string }[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const a = attrs(m[0]);
    const idKey = Object.keys(a).find((k) => /(^|:)id$/i.test(k));
    const target = idKey ? rels.get(a[idKey]) : undefined;
    if (target) sheets.push({ name: a.name ?? "Sheet", path: resolve(target) });
  }
  if (!sheets.length) {
    for (const k of [...byName.keys()].filter((k) => k.startsWith("xl/worksheets/")).sort()) sheets.push({ name: k.split("/").pop()?.replace(/\.xml$/i, "") ?? "Sheet", path: k });
  }

  return sheets.slice(0, MAX_SHEETS + 1).map(({ name, path }) => {
    const body = xml(path);
    const rows: string[][] = [];
    for (const rm of body.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const inner = rm[1];
      if (!inner) continue;
      const row: string[] = [];
      let next = 0;
      for (const cm of inner.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const a = attrs(cm[1] ?? "");
        const col = a.r ? colIndex(a.r) : next;
        next = col + 1;
        if (col < 0 || col >= MAX_COLS) continue;
        const content = cm[2] ?? "";
        const v = decodeXml(content.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1] ?? "");
        let text = "";
        switch (a.t) {
          case "s":
            text = sst[Number(v)] ?? "";
            break;
          case "inlineStr":
            text = textRuns(content.match(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/)?.[1] ?? "");
            break;
          case "str":
            text = v;
            break;
          case "b":
            text = v === "1" ? "TRUE" : v === "0" ? "FALSE" : v;
            break;
          case "e":
            text = "";
            break;
          case "d":
            text = v.slice(0, 16).replace("T", " ").replace(/ 00:00$/, "");
            break;
          default:
            text = v === "" ? "" : cellNumber(Number(v), xfKinds[Number(a.s ?? 0)] ?? "number", date1904);
        }
        while (row.length < col) row.push("");
        row[col] = text;
      }
      if (row.some((c) => c.trim())) rows.push(row);
    }
    return { name, rows };
  });
}

/* --- .csv / .tsv (and text exports with an .xls name) --- */

function decodeText(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return buf.toString("latin1");
  }
}

function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const counts = [",", ";", "\t"].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  const delim = counts.sort((a, b) => b.n - a.n)[0].n > 0 ? counts[0].d : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length > 5000) break;
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** An HTML page with tables (some web exports are HTML saved as .xls). */
function parseHtmlTables(html: string): Table[] {
  const strip = (s: string) => decodeXml(s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "));
  const tables: Table[] = [];
  for (const tm of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows: string[][] = [];
    for (const rm of tm[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      rows.push([...rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => strip(c[1])));
    }
    tables.push({ name: `Table ${tables.length + 1}`, rows });
  }
  return tables;
}

/** Excel 2003 XML ("SpreadsheetML"), another thing that hides behind .xls. */
function parseSpreadsheetMl(xml: string): Table[] {
  const tables: Table[] = [];
  for (const wm of xml.matchAll(/<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/g)) {
    const a = attrs(wm[1]);
    const name = a["ss:Name"] ?? a.Name ?? `Sheet ${tables.length + 1}`;
    const rows: string[][] = [];
    for (const rm of wm[2].matchAll(/<(?:\w+:)?Row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Row>)/g)) {
      const row: string[] = [];
      for (const cm of (rm[1] ?? "").matchAll(/<(?:\w+:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/g)) {
        const ca = attrs(cm[1] ?? "");
        const idx = Number(ca["ss:Index"] ?? ca.Index ?? 0);
        if (idx > 0) while (row.length < idx - 1) row.push("");
        const data = (cm[2] ?? "").match(/<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/)?.[1] ?? "";
        row.push(decodeXml(data.replace(/<[^>]+>/g, "")));
      }
      rows.push(row);
    }
    tables.push({ name, rows });
  }
  return tables;
}

function readTextSheet(buf: Buffer, filename: string): Table[] {
  const text = decodeText(buf).replace(/^\uFEFF/, "");
  const head = text.slice(0, 2000).trimStart().toLowerCase();
  if (head.startsWith("<")) {
    if (/urn:schemas-microsoft-com:office:spreadsheet/.test(text.slice(0, 5000))) return parseSpreadsheetMl(text);
    const tables = parseHtmlTables(text);
    if (tables.length) return tables;
    throw new FileProblem("Couldn't find a table in this file. Export it as .xlsx or CSV.");
  }
  return [{ name: filename.replace(/\.[^.]+$/, "") || "CSV", rows: parseCsv(text) }];
}

/* --- old binary .xls (Excel 97-2003, BIFF8 inside an OLE compound file) --- */

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;

/** The "Workbook" stream out of an OLE compound file. */
function oleWorkbookStream(buf: Buffer): Buffer {
  const bad = () => new FileProblem("This .xls file looks damaged. Open it in Excel, Numbers or Google Sheets and save it as .xlsx or CSV.");
  if (buf.length < 512) throw bad();
  const sectorSize = 1 << buf.readUInt16LE(30);
  const miniSize = 1 << buf.readUInt16LE(32);
  if (sectorSize !== 512 && sectorSize !== 4096) throw bad();
  const dirStart = buf.readUInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const miniFatStart = buf.readUInt32LE(60);
  let difatNext = buf.readUInt32LE(68);
  // The header takes the first sector's place, so sector n starts at (n + 1) × size.
  const sectors = Math.ceil((buf.length - sectorSize) / sectorSize);
  const sectorAt = (id: number) => {
    if (id >= sectors) throw bad();
    const start = (id + 1) * sectorSize;
    return buf.subarray(start, Math.min(buf.length, start + sectorSize));
  };

  // The FAT: its sector list starts in the header, then runs on through DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = buf.readUInt32LE(76 + i * 4);
    if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
  }
  for (let guard = 0; difatNext !== END_OF_CHAIN && difatNext !== FREE_SECT && guard < sectors; guard++) {
    const sec = sectorAt(difatNext);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) {
      const s = sec.readUInt32LE(i * 4);
      if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
    }
    difatNext = sec.readUInt32LE(per * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const sec = sectorAt(s);
    for (let i = 0; i + 4 <= sec.length; i += 4) fat.push(sec.readUInt32LE(i));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let s = start; s !== END_OF_CHAIN && s !== FREE_SECT; s = table[s]) {
      if (s >= table.length || out.length > table.length) throw bad();
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number) => Buffer.concat(chain(start, fat).map(sectorAt));

  const dir = readChain(dirStart);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLen = dir.readUInt16LE(off + 64);
    const name = dir.toString("utf16le", off, off + Math.max(0, Math.min(64, nameLen) - 2));
    entries.push({ name, type: dir[off + 66], start: dir.readUInt32LE(off + 116), size: dir.readUInt32LE(off + 120) });
  }
  const root = entries[0];
  const book = entries.find((e) => e.type === 2 && /^(workbook|book)$/i.test(e.name));
  if (!book) {
    if (entries.some((e) => /encryptedpackage/i.test(e.name))) throw new FileProblem("This spreadsheet is password-protected. Save a copy without the password and upload that.");
    throw new FileProblem("This isn't an Excel spreadsheet. Export it as .xlsx or CSV.");
  }
  if (book.size >= miniCutoff || !root) return readChain(book.start).subarray(0, book.size);

  // Small streams live in the mini stream, in 64-byte pieces.
  const miniFatBuf = miniFatStart === END_OF_CHAIN ? Buffer.alloc(0) : readChain(miniFatStart);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBuf.length; i += 4) miniFat.push(miniFatBuf.readUInt32LE(i));
  const miniStream = readChain(root.start);
  return Buffer.concat(chain(book.start, miniFat).map((s) => miniStream.subarray(s * miniSize, s * miniSize + miniSize))).subarray(0, book.size);
}

/** Reads bytes across a BIFF record and its CONTINUE records (the shared strings table spans several). */
class ChunkReader {
  private ci = 0;
  private off = 0;
  constructor(private chunks: Buffer[]) {}
  private ensure(): boolean {
    while (this.ci < this.chunks.length && this.off >= this.chunks[this.ci].length) {
      this.ci++;
      this.off = 0;
    }
    return this.ci < this.chunks.length;
  }
  get done(): boolean {
    return !this.ensure();
  }
  u8(): number {
    if (!this.ensure()) throw new Error("eof");
    return this.chunks[this.ci][this.off++];
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number) {
    for (let left = n; left > 0; ) {
      if (!this.ensure()) throw new Error("eof");
      const take = Math.min(left, this.chunks[this.ci].length - this.off);
      this.off += take;
      left -= take;
    }
  }
  /** Characters of a string; when they run into the next CONTINUE, that one starts with a fresh "wide or not" flag. */
  chars(count: number, wide: boolean): string {
    let s = "";
    let left = count;
    let w = wide;
    while (left > 0) {
      const chunk = this.chunks[this.ci];
      if (!chunk) throw new Error("eof");
      if (this.off >= chunk.length) {
        this.ci++;
        this.off = 0;
        const next = this.chunks[this.ci];
        if (!next) throw new Error("eof");
        w = (next[this.off++] & 1) === 1;
        continue;
      }
      const room = Math.floor((chunk.length - this.off) / (w ? 2 : 1));
      const take = Math.min(left, room);
      if (take <= 0) {
        this.off = chunk.length;
        continue;
      }
      s += w ? chunk.toString("utf16le", this.off, this.off + take * 2) : chunk.toString("latin1", this.off, this.off + take);
      this.off += take * (w ? 2 : 1);
      left -= take;
    }
    return s;
  }
}

/** XLUnicodeString inside one record: 16-bit length (8-bit for short ones), a flags byte, then the characters. */
function biffString(data: Buffer, offset: number, shortLength = false): { text: string; end: number } {
  if (offset >= data.length) return { text: "", end: offset };
  const cch = shortLength ? data[offset] : data.readUInt16LE(offset);
  let p = offset + (shortLength ? 1 : 2);
  const flags = data[p++] ?? 0;
  const wide = (flags & 1) === 1;
  let runs = 0;
  let ext = 0;
  if (flags & 8) {
    runs = data.readUInt16LE(p);
    p += 2;
  }
  if (flags & 4) {
    ext = data.readUInt32LE(p);
    p += 4;
  }
  const bytes = cch * (wide ? 2 : 1);
  const text = wide ? data.toString("utf16le", p, Math.min(data.length, p + bytes)) : data.toString("latin1", p, Math.min(data.length, p + bytes));
  return { text, end: p + bytes + runs * 4 + ext };
}

function rkNumber(raw: number): number {
  const div100 = (raw & 1) === 1;
  let v: number;
  if (raw & 2) v = (raw | 0) >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((raw & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return div100 ? v / 100 : v;
}

function readXls(buf: Buffer): Table[] {
  const wb = oleWorkbookStream(buf);
  type Rec = { type: number; data: Buffer; pos: number };
  const recs: Rec[] = [];
  for (let pos = 0; pos + 4 <= wb.length; ) {
    const type = wb.readUInt16LE(pos);
    const len = wb.readUInt16LE(pos + 2);
    recs.push({ type, data: wb.subarray(pos + 4, Math.min(wb.length, pos + 4 + len)), pos });
    pos += 4 + len;
  }
  if (!recs.length || recs[0].type !== 0x0809) throw new FileProblem("This .xls file looks damaged. Save it as .xlsx or CSV and upload that.");
  if (recs[0].data.readUInt16LE(0) !== 0x0600) throw new FileProblem("This is a very old Excel file. Open it in Excel, Numbers or Google Sheets and save it as .xlsx or CSV.");

  const sst: string[] = [];
  const formats = new Map<number, string>();
  const xfKinds: NumFormat[] = [];
  const xfFormat: number[] = [];
  const bound: { pos: number; name: string; dt: number }[] = [];
  let date1904 = false;

  // Workbook globals: up to the first EOF.
  let i = 0;
  for (; i < recs.length; i++) {
    const r = recs[i];
    if (r.type === 0x000a) break;
    if (r.type === 0x002f) throw new FileProblem("This spreadsheet is password-protected. Save a copy without the password and upload that.");
    if (r.type === 0x0022 && r.data.length >= 2) date1904 = r.data.readUInt16LE(0) === 1;
    if (r.type === 0x041e && r.data.length >= 3) formats.set(r.data.readUInt16LE(0), biffString(r.data, 2).text);
    if (r.type === 0x00e0 && r.data.length >= 4) xfFormat.push(r.data.readUInt16LE(2));
    if (r.type === 0x0085 && r.data.length >= 8) bound.push({ pos: r.data.readUInt32LE(0), dt: r.data[5], name: biffString(r.data, 6, true).text });
    if (r.type === 0x00fc) {
      const chunks = [r.data];
      while (recs[i + 1]?.type === 0x003c) chunks.push(recs[++i].data);
      const rd = new ChunkReader(chunks);
      try {
        rd.skip(4);
        const unique = rd.u32();
        for (let k = 0; k < unique && !rd.done; k++) {
          const cch = rd.u16();
          const flags = rd.u8();
          const runs = flags & 8 ? rd.u16() : 0;
          const ext = flags & 4 ? rd.u32() : 0;
          sst.push(rd.chars(cch, (flags & 1) === 1));
          rd.skip(runs * 4 + ext);
        }
      } catch {
        // A cut-off table: keep the strings read so far.
      }
    }
  }
  for (const f of xfFormat) xfKinds.push(formatKind(f, formats.get(f)));

  const tables: Table[] = [];
  const kindOf = (xf: number) => xfKinds[xf] ?? "number";
  for (const b of bound) {
    if (b.dt !== 0) continue; // worksheets only (no charts or macros)
    const start = recs.findIndex((r) => r.pos === b.pos);
    if (start < 0 || recs[start].type !== 0x0809) continue;
    const cells = new Map<number, string[]>();
    const put = (row: number, col: number, text: string) => {
      if (col >= MAX_COLS || row > 65535) return;
      const r = cells.get(row) ?? [];
      while (r.length < col) r.push("");
      r[col] = text;
      cells.set(row, r);
    };
    let depth = 0;
    let pendingFormula: { row: number; col: number } | null = null;
    for (let k = start; k < recs.length; k++) {
      const { type, data: d } = recs[k];
      if (type === 0x0809) {
        depth++;
        continue;
      }
      if (type === 0x000a) {
        if (--depth <= 0) break;
        continue;
      }
      if (depth !== 1) continue;
      if (type === 0x0207) {
        // STRING: the text result of the formula just before it
        if (pendingFormula) put(pendingFormula.row, pendingFormula.col, biffString(d, 0).text);
        pendingFormula = null;
        continue;
      }
      if (d.length < 6) continue;
      const row = d.readUInt16LE(0);
      const col = d.readUInt16LE(2);
      switch (type) {
        case 0x00fd: // LABELSST
          if (d.length >= 10) put(row, col, sst[d.readUInt32LE(6)] ?? "");
          break;
        case 0x0204: // LABEL
        case 0x00d6: // RSTRING
          put(row, col, biffString(d, 6).text);
          break;
        case 0x0203: // NUMBER
          if (d.length >= 14) put(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
          break;
        case 0x027e: // RK
          if (d.length >= 10) put(row, col, cellNumber(rkNumber(d.readUInt32LE(6)), kindOf(d.readUInt16LE(4)), date1904));
          break;
        case 0x00bd: {
          // MULRK: several RK cells in a row
          const last = d.readUInt16LE(d.length - 2);
          for (let c = col, p = 4; c <= last && p + 6 <= d.length - 2; c++, p += 6) put(row, c, cellNumber(rkNumber(d.readUInt32LE(p + 2)), kindOf(d.readUInt16LE(p)), date1904));
          break;
        }
        case 0x0205: // BOOLERR
          if (d.length >= 8) put(row, col, d[7] ? "" : d[6] ? "TRUE" : "FALSE");
          break;
        case 0x0006: {
          // FORMULA: the cached result
          if (d.length < 14) break;
          if (d.readUInt16LE(12) === 0xffff) {
            if (d[6] === 0) pendingFormula = { row, col };
            else if (d[6] === 1) put(row, col, d[8] ? "TRUE" : "FALSE");
          } else put(row, col, cellNumber(d.readDoubleLE(6), kindOf(d.readUInt16LE(4)), date1904));
          break;
        }
      }
    }
    tables.push({ name: b.name || `Sheet ${tables.length + 1}`, rows: [...cells.entries()].sort((a, z) => a[0] - z[0]).map(([, r]) => r) });
  }
  return tables;
}

/** A spreadsheet file (any kind we take) as text for Claude. */
export function spreadsheetText(buf: Buffer, kind: "xlsx" | "xls" | "text", filename: string): string {
  const tables = kind === "xlsx" ? readXlsx(buf) : kind === "xls" ? readXls(buf) : readTextSheet(buf, filename);
  const text = tablesToText(tables);
  if (!text.trim()) throw new FileProblem("The file is empty: no rows with numbers in it.");
  return text;
}

/* ------------------------------------------------------------------ */
/* Filing an export                                                    */
/* ------------------------------------------------------------------ */

/** One weekly-review upload's result: the line for the list, plus one line per post or account for an export. */
export type WeeklyFileResult = WeeklyItem & { details?: string[] };

/** Reading exports matters more than cost (a few a week), so the same model as screenshots (Sonnet). */
const DOC_MODEL = () => env.replyModel;
const MAX_ITEMS = 60;

const DOC_MIME: Record<"pdf" | "xlsx" | "xls" | "text", string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  text: "text/csv",
};

function cut(s: string | null | undefined, n: number): string {
  const v = (s ?? "").trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? null : n.toLocaleString("en-IN"));
const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00${TZ_OFFSET}`).toLocaleDateString(LOCALE, { day: "numeric", month: "short", timeZone: TZ });
const platformLabel = (p: string) => (p === "x" ? "X" : p === "linkedin" ? "LinkedIn" : p === "instagram" ? "Instagram" : p);

function clean(v: number | null | undefined, decimals = false): number | null {
  if (v === null || v === undefined || !Number.isFinite(v) || v < 0) return null;
  return decimals ? Math.round(v * 10) / 10 : Math.round(v);
}

function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}
function overlap(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** The part of a post link that names the post: a LinkedIn activity id, an X status id or an Instagram shortcode. */
function linkKey(url: string): string {
  const u = url.trim();
  return (
    u.match(/(?:activity|ugcPost|share|groupPost)[:-](?:\d+-)?(\d{10,})/i)?.[1] ??
    u.match(/(?:twitter|x)\.com\/[^/]+\/status(?:es)?\/(\d+)/i)?.[1] ??
    u.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([^/?#]+)/i)?.[1] ??
    ""
  );
}

/** The words in a LinkedIn post link ("/posts/sam_payroll-software-question-share-75…" → "payroll software question"), the post's first words. */
function linkSlug(url: string): string {
  const m = url.match(/linkedin\.com\/posts\/[^_/]+_([^/?#]+?)-(?:activity|ugcPost|share)-\d{10,}/i);
  return m ? m[1].replace(/-+/g, " ").trim() : "";
}

function httpLink(url: string): string {
  const u = url.trim();
  return /^https?:\/\/\S+$/i.test(u) ? u.slice(0, 500) : "";
}

async function logCost(usage: { inputTokens: number; outputTokens: number } | undefined, what: string, actor: string): Promise<void> {
  if (!usage || (!usage.inputTokens && !usage.outputTokens)) return;
  try {
    const db = await getDb();
    await db.insert(schema.toolUsage).values({
      date: todayIST(),
      tool: "anthropic",
      used: Math.round(estimateCostUsd(usage.inputTokens, usage.outputTokens, DOC_MODEL()) * 10_000) / 10_000,
      notes: `${what} (${DOC_MODEL()}): ${usage.inputTokens} in / ${usage.outputTokens} out tokens`,
      createdBy: actor,
    });
  } catch (err) {
    console.error("[weekly-review] cost log failed:", err);
  }
}

/** null when Claude may run, else the reason it can't. */
async function claudeBlocked(): Promise<string | null> {
  if (!aiEnabled()) return "Claude isn't connected to the GTM engine yet (no API key).";
  const b = await aiBudget();
  return b.over ? budgetMessage(b) : null;
}

type Item = AnalyticsShot & { postUrl: string };

/**
 * Which of our accounts an item belongs to; creates the account when it's new.
 * The same rules as a screenshot (intake.ts): the company page is the company's,
 * a teammate's name or handle is theirs, anything else is the uploader's.
 */
async function matchAccount(item: Item, user: Uploader, cache: Map<string, SocialAccount>): Promise<SocialAccount> {
  const platform = item.platform === "unknown" ? "linkedin" : item.platform;
  const name = item.accountName.trim().toLowerCase().replace(/^@/, "");
  const key = `${platform}:${item.isCompanyPage ? "company" : name}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const db = await getDb();
  const accounts = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.platform, platform));
  const isUs = item.isCompanyPage || isCompanyName(name);
  let owner = isUs ? COMPANY_OWNER : "";
  let found: SocialAccount | undefined;
  if (!owner && name) found = accounts.find((a) => a.owner !== COMPANY_OWNER && ((a.handle && name.includes(a.handle.toLowerCase())) || name.includes(a.owner)));
  if (!found) {
    if (!owner) owner = ownerKeyFor(user);
    found = accounts.find((a) => a.owner === owner);
  }
  if (!found) {
    [found] = await db
      .insert(schema.socialAccounts)
      .values({ platform, owner, label: `${ownerLabel(owner)} on ${platformLabel(platform)}`, handle: item.accountName.replace(/^@/, "").slice(0, 80), active: true })
      .returning();
  }
  cache.set(key, found);
  return found;
}

/** The post's publish date, if the file gave a real one (never after today). */
function postDateOf(item: Item, today: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(item.postDate) && item.postDate <= today ? item.postDate : "";
}

/** A post on the calendar for an item: by its link, else same account within 2 days and a similar first line; else added as posted. */
async function matchPost(item: Item, account: SocialAccount, user: Uploader, today: string): Promise<{ post: Post; created: boolean }> {
  const db = await getDb();
  const P = schema.posts;
  const date = postDateOf(item, today);
  const hook = item.postHook.trim();
  const link = httpLink(item.postUrl);
  const key = linkKey(link);
  // Without the post's text, the words in its link are the next best thing to match on.
  const matchText = hook || linkSlug(link);
  const postedAt = date ? istDateTime(date, "12:00") : new Date();
  let post: Post | undefined;
  if (key) {
    [post] = await db
      .select()
      .from(P)
      .where(and(eq(P.accountId, account.id), ilike(P.link, `%${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)))
      .orderBy(desc(P.id))
      .limit(1);
  }
  if (!post) {
    const near = date
      ? and(
          eq(P.accountId, account.id),
          ne(P.status, "Idea"),
          or(
            and(gte(P.postedAt, istDateTime(addDays(date, -2), "00:00")), lte(P.postedAt, istDateTime(addDays(date, 2), "23:59"))),
            and(gte(P.scheduledFor, istDateTime(addDays(date, -2), "00:00")), lte(P.scheduledFor, istDateTime(addDays(date, 2), "23:59"))),
          ),
        )
      : and(eq(P.accountId, account.id), ne(P.status, "Idea"), gte(P.createdAt, new Date(Date.now() - 60 * 86_400_000)));
    // Leave out posts that already carry another post's link.
    const candidates = (await db.select().from(P).where(near).orderBy(desc(P.id)).limit(30)).filter((p) => !key || !p.link || !linkKey(p.link) || linkKey(p.link) === key);
    const scored = candidates.map((p) => ({ p, s: matchText ? overlap(matchText, `${p.hook} ${p.body}`) : 0 })).sort((a, b) => b.s - a.s);
    const sameDay = date ? candidates.filter((p) => [p.postedAt, p.scheduledFor].some((d) => d && toYmd(d) === date)) : [];
    post =
      scored.find((c) => c.s >= 0.5)?.p ??
      (date && !hook ? (sameDay.length === 1 ? sameDay[0] : !matchText && candidates.length === 1 ? candidates[0] : undefined) : undefined);
  }
  if (post) {
    const patch: Partial<typeof P.$inferInsert> = {};
    if (post.status !== "Posted" || !post.postedAt) Object.assign(patch, { status: "Posted", postedAt: post.postedAt ?? postedAt });
    if (link && !post.link) patch.link = link;
    if (Object.keys(patch).length) [post] = await db.update(P).set({ ...patch, updatedBy: user.email }).where(eq(P.id, post.id)).returning();
    return { post, created: false };
  }
  const name = platformLabel(account.platform);
  const [created] = await db
    .insert(P)
    .values({
      accountId: account.id,
      hook: cut(hook || (matchText ? `${matchText.charAt(0).toUpperCase()}${matchText.slice(1)}…` : `${name} post${date ? ` on ${dayLabel(date)}` : ""}`), 300),
      status: "Posted",
      postedAt,
      link,
      createdBy: user.email,
      notes: date ? "Added from a weekly review export." : "Added from a weekly review export; the post date wasn't in it, so it's filed on the upload day.",
    })
    .returning();
  return { post: created, created: true };
}

/** One export (spreadsheet or PDF) → numbers saved against the right posts and accounts. */
async function fileDocument(data: Buffer, filename: string, kind: "pdf" | "xlsx" | "xls" | "text", user: Uploader): Promise<WeeklyFileResult> {
  const db = await getDb();
  const contentHash = createHash("sha256").update(data).digest("hex");
  const seen = await db.query.screenshots.findFirst({ where: eq(schema.screenshots.contentHash, contentHash), columns: { id: true } });
  if (seen) return { ok: true, line: `${filename}: already uploaded before, skipped.` };

  let doc: DocumentInput;
  try {
    doc = kind === "pdf" ? { kind: "pdf", data } : { kind: "text", text: spreadsheetText(data, kind, filename) };
  } catch (err) {
    if (err instanceof FileProblem) return { ok: false, line: `${filename}: ${err.message}` };
    console.error("[weekly-review] couldn't read spreadsheet:", err);
    return { ok: false, line: `${filename}: couldn't open this spreadsheet. Save it as .xlsx or CSV and try again.` };
  }
  if (kind === "pdf") {
    // A rough page count (it can miss pages in compressed PDFs): big PDFs cost a lot to read.
    const pages = (data.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
    if (pages > 40) return { ok: false, line: `${filename}: ${pages} pages is too many. Upload only the analytics pages (up to 40).` };
  }

  const blocked = await claudeBlocked();
  if (blocked) return { ok: false, blocked: true, line: `${filename}: ${blocked}` };
  const today = todayIST();
  const res = await readAnalyticsDocument(doc, { filename, today, model: DOC_MODEL() });
  await logCost(res.usage, `weekly review: read ${kind === "pdf" ? "PDF" : "spreadsheet"}`, user.email);
  if (!res.ok) return { ok: false, line: `${filename}: couldn't read it (${res.error}).` };
  return saveDocumentReading(res.value, { data, filename, kind, contentHash, today, user });
}

/**
 * File what Claude read in an export (no Claude call here): match or add each
 * post and account, keep the file, and save the numbers against it.
 */
export async function saveDocumentReading(
  reading: DocumentReading,
  file: { data: Buffer; filename: string; kind: "pdf" | "xlsx" | "xls" | "text"; contentHash: string; today: string; user: Uploader },
): Promise<WeeklyFileResult> {
  const { data, filename, kind, contentHash, today, user } = file;
  const db = await getDb();
  // The same reading as a screenshot, plus the link (DocumentItem → Item fails to compile if intake's reading changes).
  const items: Item[] = reading.items.filter((it: DocumentItem) => it.kind !== "other").slice(0, MAX_ITEMS);
  if (!items.length) return { ok: false, line: `${filename}: no post or account numbers found. ${cut(reading.notes, 160)}` };

  // A date-range export (LinkedIn's content export) also lists older posts, with only that range's numbers.
  // Posts from more than a week before the range are left out, and a post from just before it only gets
  // these numbers if they're higher than what's saved, so a post's numbers never go down.
  const periodStart = isYmd(reading.periodStart) && reading.periodStart <= today ? reading.periodStart : "";
  const oldest = periodStart ? addDays(periodStart, -7) : "";
  const tooOld = items.filter((it) => it.kind === "post" && oldest && postDateOf(it, today) && postDateOf(it, today) < oldest);
  const cache = new Map<string, SocialAccount>();
  const resolved: { item: Item; account: SocialAccount; post?: Post; created?: boolean }[] = [];
  for (const item of items) {
    if (tooOld.includes(item)) continue;
    const account = await matchAccount(item, user, cache);
    if (item.kind === "post") resolved.push({ item, account, ...(await matchPost(item, account, user, today)) });
    else resolved.push({ item, account });
  }
  const partial = resolved.filter((r) => r.post && !r.created && periodStart && postDateOf(r.item, today) && postDateOf(r.item, today) < periodStart);
  const saved = await latestMetricsFor(partial.map((r) => r.post?.id ?? 0));
  const lower = new Set(
    partial.filter((r) => {
      const before = saved.get(r.post?.id ?? 0)?.impressions;
      const now = clean(r.item.impressions);
      return typeof before === "number" && (now === null || now <= before);
    }),
  );
  if (!resolved.length) {
    return { ok: true, line: `${filename}: nothing new. Its ${tooOld.length} post${tooOld.length === 1 ? " is" : "s are"} from before ${dayLabel(oldest)}, so only part of their numbers are in it.` };
  }
  const posts = resolved.filter((r) => r.post);
  const [stored] = await db
    .insert(schema.screenshots)
    .values({
      filename: filename.slice(0, 200),
      mime: DOC_MIME[kind],
      bytes: data.length,
      data,
      kind: posts.length ? "post" : "account",
      postId: posts.length === 1 ? (posts[0].post?.id ?? null) : null,
      accountId: resolved[0].account.id,
      extracted: reading as unknown as Record<string, unknown>,
      extractionStatus: "done",
      uploadedBy: user.email,
      contentHash,
    })
    .returning({ id: schema.screenshots.id });

  const details: string[] = [];
  const week = weekStart(today);
  for (const r of resolved) {
    const { item, account, post, created } = r;
    const where = `${platformLabel(account.platform)} · ${ownerLabel(account.owner)}`;
    if (lower.has(r) && post) {
      const ymd = post.postedAt ? toYmd(post.postedAt) : "";
      details.push(`${where} · post${ymd ? ` on ${dayLabel(ymd)}` : ""}: kept the higher numbers already saved (this file only has part of its numbers).`);
      continue;
    }
    if (!post) {
      await db.insert(schema.accountSnapshots).values({
        accountId: account.id,
        weekStarting: week,
        followers: clean(item.followers),
        profileViews: clean(item.profileViews),
        searchAppearances: clean(item.searchAppearances),
        impressionsWeek: clean(item.periodImpressions),
        source: "screenshot",
        screenshotId: stored.id,
        notes: cut(`From ${filename}. ${item.periodDays ? `${item.periodDays}-day numbers. ` : ""}${item.notes}`, 400),
        createdBy: user.email,
      });
      const bits = [fmt(clean(item.followers)) && `${fmt(clean(item.followers))} followers`, fmt(clean(item.periodImpressions)) && `${fmt(clean(item.periodImpressions))} impressions`].filter(Boolean);
      details.push(`${where} · account numbers${bits.length ? `: ${bits.join(", ")}` : ""}.`);
      continue;
    }
    await db.insert(schema.postMetrics).values({
      postId: post.id,
      impressions: clean(item.impressions),
      reach: clean(item.reach),
      avgWatchSec: clean(item.avgWatchSec, true),
      reactions: clean(item.reactions),
      comments: clean(item.comments),
      shares: clean(item.shares),
      saves: clean(item.saves),
      profileVisits: clean(item.profileVisits),
      follows: clean(item.follows),
      websiteClicks: clean(item.websiteClicks),
      source: "screenshot",
      screenshotId: stored.id,
      notes: cut(`From ${filename}. ${item.notes}`, 400),
      createdBy: user.email,
    });
    const ymd = post.postedAt ? toYmd(post.postedAt) : "";
    const hook = item.postHook.trim();
    const nums = [fmt(clean(item.impressions)) && `${fmt(clean(item.impressions))} impressions`, fmt(clean(item.reactions)) && `${fmt(clean(item.reactions))} reactions`].filter(Boolean);
    details.push(
      `${where} · post${ymd ? ` on ${dayLabel(ymd)}` : ""}${hook ? `: "${cut(hook, 50)}"` : ""}${nums.length ? `: ${nums.join(", ")}` : ""}${created ? " (added to the calendar)" : " (matched on the calendar)"}.`,
    );
  }

  if (tooOld.length) details.push(`Left out ${tooOld.length} older post${tooOld.length === 1 ? "" : "s"} (out before ${dayLabel(oldest)}): this file only has part of their numbers.`);
  const added = posts.filter((p) => p.created).length;
  const accountsSaved = resolved.length - posts.length;
  const parts = [
    posts.length ? `${posts.length} post${posts.length === 1 ? "" : "s"}${added ? ` (${added} added to the calendar)` : ""}` : "",
    accountsSaved ? "account numbers" : "",
  ].filter(Boolean);
  const first = posts[0]?.post;
  return {
    ok: true,
    postId: posts.length === 1 ? first?.id : undefined,
    date: posts.length === 1 && first?.postedAt ? toYmd(first.postedAt) : undefined,
    line: `${filename}: ${parts.join(" and ")}.`,
    details,
  };
}

/**
 * One weekly-review upload of any kind we take. Screenshots go through Claude
 * vision as before; spreadsheets and PDFs are read as described at the top.
 */
export async function fileWeeklyUpload(data: Buffer, filename: string, user: Uploader): Promise<WeeklyFileResult> {
  if (data.length > MAX_UPLOAD_BYTES) return { ok: false, line: `${filename}: over 4 MB. Export a shorter date range, or take screenshots instead.` };
  const kind = sniffUpload(data);
  switch (kind) {
    case "image":
      return fileAnalyticsShot(data, filename, user);
    case "gif":
    case "heic":
      return { ok: false, line: `${filename}: this kind of image can't be read here. Save it as PNG or JPG, or upload it from Safari.` };
    case "pdf":
      return fileDocument(data, filename, "pdf", user);
    case "zip":
      return fileDocument(data, filename, "xlsx", user);
    case "xls":
      return fileDocument(data, filename, "xls", user);
    case "text":
      return fileDocument(data, filename, "text", user);
    default:
      return { ok: false, line: `${filename}: can't read this kind of file. Use screenshots (PNG or JPG), Excel (.xlsx or .xls), CSV or PDF.` };
  }
}
