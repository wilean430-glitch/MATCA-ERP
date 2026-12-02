export function createRawBtUrl(receiptText: string) {
  return `rawbt:${encodeURIComponent(receiptText)}`;
}
