export type RawBtDispatchMode = 'text' | 'base64';

export type RawBtDispatchStatus =
  | 'dispatched'
  | 'unsupported-device'
  | 'empty-payload'
  | 'uri-too-large'
  | 'browser-unavailable'
  | 'failed';

export type RawBtDispatchOptions = {
  mode?: RawBtDispatchMode;
  maxUriLength?: number;
  requireAndroid?: boolean;
};

export type RawBtDispatchResult = {
  status: RawBtDispatchStatus;
  message: string;
  uriLength?: number;
};
