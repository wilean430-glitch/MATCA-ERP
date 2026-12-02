import { defaultPrintConfig } from '../../config/default-print-config';

export function buildThermal58mmStyles() {
  const { thermal } = defaultPrintConfig;

  return `
    @page {
      size: ${thermal.paperWidthMm}mm auto;
      margin: 0;
    }

    * {
      box-sizing: border-box;
    }

    html,
    body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #000;
      font-family: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
      font-size: ${thermal.fontSizePx}px;
      line-height: 1.35;
    }

    body {
      width: ${thermal.paperWidthMm}mm;
    }

    .ticket {
      width: ${thermal.contentWidthMm}mm;
      margin: 0 auto;
      padding: 3mm 0;
    }

    .center {
      text-align: center;
    }

    .company {
      font-size: 14px;
      font-weight: 800;
      letter-spacing: 0;
      text-transform: uppercase;
    }

    .document-title {
      margin-top: 2mm;
      font-size: 12px;
      font-weight: 800;
      text-transform: uppercase;
    }

    .muted {
      font-size: 9px;
    }

    .separator {
      border-top: 1px dashed #000;
      margin: 2.5mm 0;
    }

    .row {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
    }

    .label {
      white-space: nowrap;
    }

    .value {
      text-align: right;
      overflow-wrap: anywhere;
    }

    .section-title {
      margin-bottom: 1.5mm;
      font-weight: 800;
      text-align: center;
      text-transform: uppercase;
    }

    .product {
      margin-bottom: 2mm;
      break-inside: avoid;
    }

    .product-name {
      font-weight: 700;
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    .product-amount {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
      margin-top: 0.5mm;
    }

    .total {
      margin-top: 1mm;
      padding-top: 1mm;
      border-top: 1px solid #000;
      font-size: 12px;
      font-weight: 900;
    }

    .observations {
      overflow-wrap: anywhere;
      white-space: normal;
    }

    @media screen {
      body {
        background: #f3f4f6;
      }

      .ticket {
        min-height: 100vh;
        background: #fff;
      }
    }
  `;
}
