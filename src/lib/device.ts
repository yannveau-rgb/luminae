/** Détection OS + version / navigateur + version / type d'appareil depuis le user-agent. */

export interface DeviceInfo {
  os: string;
  browser: string;
  device_type: string; // mobile | tablette | desktop
}

function matchVersion(ua: string, regex: RegExp): string {
  const m = ua.match(regex);
  if (!m?.[1]) return '';
  const clean = m[1].replace(/_/g, '.');
  const parts = clean.split('.').slice(0, 2);
  return parts.join('.');
}

export function parseUserAgent(ua: string): DeviceInfo {
  let os = 'Autre';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const v = matchVersion(ua, /OS\s+(\d+[._]\d+)/i);
    os = v ? `iOS ${v}` : 'iOS';
  } else if (/Android/i.test(ua)) {
    const v = matchVersion(ua, /Android\s+(\d+(?:\.\d+)?)/i);
    os = v ? `Android ${v}` : 'Android';
  } else if (/Windows/i.test(ua)) {
    const nt = ua.match(/Windows NT\s+(\d+\.\d+)/i)?.[1];
    if (nt === '10.0') os = 'Windows 10/11';
    else if (nt === '6.3') os = 'Windows 8.1';
    else if (nt === '6.2') os = 'Windows 8';
    else if (nt === '6.1') os = 'Windows 7';
    else os = 'Windows';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    const v = matchVersion(ua, /Mac OS X\s+(\d+[._]\d+)/i);
    os = v ? `macOS ${v}` : 'macOS';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Autre';
  if (/EdgA?\/|EdgiOS\//i.test(ua)) {
    const v = matchVersion(ua, /Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/i);
    browser = v ? `Edge ${v}` : 'Edge';
  } else if (/OPR\/|Opera/i.test(ua)) {
    const v = matchVersion(ua, /(?:OPR|Opera)\/(\d+(?:\.\d+)?)/i);
    browser = v ? `Opera ${v}` : 'Opera';
  } else if (/Firefox\/|FxiOS\//i.test(ua)) {
    const v = matchVersion(ua, /(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/i);
    browser = v ? `Firefox ${v}` : 'Firefox';
  } else if (/Chrome\/|CriOS\//i.test(ua)) {
    const v = matchVersion(ua, /(?:Chrome|CriOS)\/(\d+(?:\.\d+)?)/i);
    browser = v ? `Chrome ${v}` : 'Chrome';
  } else if (/Safari\//i.test(ua)) {
    const v = matchVersion(ua, /Version\/(\d+(?:\.\d+)?)/i);
    browser = v ? `Safari ${v}` : 'Safari';
  }

  let device_type = 'desktop';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    device_type = 'tablette';
  } else if (/iPhone|Android.*Mobile|Mobile|webOS/i.test(ua)) {
    device_type = 'mobile';
  }

  return { os, browser, device_type };
}

/**
 * Tags de contexte utilisés pour prioriser les articles RAG.
 * Normalise vers les noms de base (ex. « macOS 15.1 » → « mac »).
 */
export function contextTags(info: DeviceInfo): string[] {
  const tags: string[] = [];
  const baseOs = info.os.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (baseOs) {
    tags.push(baseOs === 'macos' ? 'mac' : baseOs);
  }
  if (info.device_type) tags.push(info.device_type.toLowerCase());
  if (info.device_type === 'desktop') tags.push('ordinateur');
  const baseBrowser = info.browser.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (baseBrowser) tags.push(baseBrowser);
  return tags;
}
