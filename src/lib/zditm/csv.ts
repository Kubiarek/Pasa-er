export type CsvRow = Record<string, string>;

/**
 * Parser RFC-4180 CSV ze wsparciem dla cudzysłowów, znaków nowej linii CRLF/LF
 * oraz automatycznym usuwaniem UTF-8 BOM z początku pliku.
 */
export function parseCsv(rawInput: string): CsvRow[] {
  const input = rawInput.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '"') {
      if (quoted && input[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }

  if (value || row.length) {
    row.push(value);
    if (row.some(Boolean)) rows.push(row);
  }

  const [headers = [], ...values] = rows;
  return values.map((line) => Object.fromEntries(headers.map((header, index) => [header, line[index] ?? ""])));
}
