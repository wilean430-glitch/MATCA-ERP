const pointsPerMm = 72 / 25.4;

export type LetterPdfLayout = {
  pageWidth: number;
  pageHeight: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  contentWidth: number;
  footerY: number;
};

export function createLetterPdfLayout(input: {
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
}): LetterPdfLayout {
  const pageWidth = 612;
  const pageHeight = 792;
  const marginTop = mmToPt(input.marginTopMm);
  const marginRight = mmToPt(input.marginRightMm);
  const marginBottom = mmToPt(input.marginBottomMm);
  const marginLeft = mmToPt(input.marginLeftMm);

  return {
    pageWidth,
    pageHeight,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    contentWidth: pageWidth - marginLeft - marginRight,
    footerY: marginBottom - 12,
  };
}

function mmToPt(value: number) {
  return value * pointsPerMm;
}
