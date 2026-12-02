export type ReceiptPayload = {
  visitId: string;
  content: string;
};

export function buildReceiptPayload(visitId: string): ReceiptPayload {
  return {
    visitId,
    content: '',
  };
}
