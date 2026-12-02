type NavigatorWithUserAgentData = Navigator & {
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
};

export function isAndroidDevice(navigatorRef: NavigatorWithUserAgentData | undefined = getNavigator()) {
  if (!navigatorRef) return false;
  const platform = navigatorRef.userAgentData?.platform ?? '';
  const userAgent = navigatorRef.userAgent ?? '';
  return /android/i.test(`${platform} ${userAgent}`);
}

function getNavigator() {
  if (typeof navigator === 'undefined') return undefined;
  return navigator as NavigatorWithUserAgentData;
}
