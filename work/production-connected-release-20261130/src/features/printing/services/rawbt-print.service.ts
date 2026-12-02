import { dispatchToRawBt } from '../adapters/rawbt.adapter';
import type { ThermalTextOutput } from '../renderers/thermal-text.renderer';
import type { RawBtDispatchOptions, RawBtDispatchResult } from '../types/rawbt.types';

export function printWithRawBt(output: ThermalTextOutput, options?: RawBtDispatchOptions): RawBtDispatchResult {
  return dispatchToRawBt(output, options);
}
