import { defaultPrintConfig } from '../config/default-print-config';
import type { ThermalTextOutput } from '../renderers/thermal-text.renderer';
import type { RawBtDispatchOptions, RawBtDispatchResult } from '../types/rawbt.types';
import { isAndroidDevice } from '../utils/device-detection.utils';

export function createRawBtUri(output: ThermalTextOutput, options: RawBtDispatchOptions = {}) {
  const mode = options.mode ?? defaultPrintConfig.rawBt.preferredMode;
  const text = output.text;

  if (mode === 'base64') {
    return `rawbt:base64,${encodeURIComponent(encodeUtf8Base64(text))}`;
  }

  return `rawbt:${encodeURIComponent(text)}`;
}

export function dispatchToRawBt(output: ThermalTextOutput, options: RawBtDispatchOptions = {}): RawBtDispatchResult {
  if (options.requireAndroid !== false && !isAndroidDevice()) {
    return {
      status: 'unsupported-device',
      message: 'RawBT solo está disponible desde un dispositivo Android.',
    };
  }

  if (!output.text.trim()) {
    return {
      status: 'empty-payload',
      message: 'No fue posible preparar el ticket.',
    };
  }

  if (typeof window === 'undefined') {
    return {
      status: 'browser-unavailable',
      message: 'RawBT solo puede abrirse desde el navegador.',
    };
  }

  try {
    const uri = createRawBtUri(output, options);
    const maxUriLength = options.maxUriLength ?? defaultPrintConfig.rawBt.maxUriLength;

    if (uri.length > maxUriLength) {
      return {
        status: 'uri-too-large',
        message: 'El ticket es demasiado grande para enviarse a RawBT. Puedes utilizar la impresión normal del navegador.',
        uriLength: uri.length,
      };
    }

    window.location.href = uri;
    return {
      status: 'dispatched',
      message: 'Ticket enviado a RawBT.',
      uriLength: uri.length,
    };
  } catch {
    return {
      status: 'failed',
      message: 'No fue posible abrir RawBT. Verifica que la aplicación esté instalada.',
    };
  }
}

function encodeUtf8Base64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  if (typeof btoa === 'function') return btoa(binary);
  return encodeBinaryBase64(binary);
}

function encodeBinaryBase64(binary: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';

  for (let index = 0; index < binary.length; index += 3) {
    const first = binary.charCodeAt(index);
    const hasSecond = index + 1 < binary.length;
    const hasThird = index + 2 < binary.length;
    const second = hasSecond ? binary.charCodeAt(index + 1) : 0;
    const third = hasThird ? binary.charCodeAt(index + 2) : 0;
    const triplet = (first << 16) | ((second || 0) << 8) | (third || 0);

    output += alphabet[(triplet >> 18) & 63];
    output += alphabet[(triplet >> 12) & 63];
    output += hasSecond ? alphabet[(triplet >> 6) & 63] : '=';
    output += hasThird ? alphabet[triplet & 63] : '=';
  }

  return output;
}
