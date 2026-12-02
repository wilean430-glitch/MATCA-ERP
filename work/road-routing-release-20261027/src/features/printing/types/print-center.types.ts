export type PrintCenterActionId = 'browser-ticket' | 'rawbt' | 'pdf-preview' | 'pdf-download';

export type PrintCenterStatusKind = 'success' | 'warning';

export type PrintCenterStatusMessage = {
  kind: PrintCenterStatusKind;
  text: string;
};

export type PrintCenterOption = {
  id: PrintCenterActionId;
  title: string;
  description: string;
  actionLabel: string;
  available: boolean;
};
