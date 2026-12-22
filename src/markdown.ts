/** Outside text goes in table cells: keep it on one line and unable to break the table. */
export const cell = (text: string, max = 120) => {
  const line = text.replace(/[|`<>\s]+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
