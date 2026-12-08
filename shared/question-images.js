// Bundled originals are also available in the offline shell.
export const studyImages = {
  'chest-pa': {
    url:'chest-pa', alt:'Frontal chest radiograph with side markers',
    sourceUrl:'https://commons.wikimedia.org/wiki/File:Normal_posteroanterior_(PA)_chest_radiograph_(X-ray).jpg',
    credit:'Mikael Häggström', license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/'
  },
  'ptb-xl-00017': {
    url:'ptb-xl-00017', alt:'Twelve-lead ECG with consecutive 2.5-second columns and a continuous lead II rhythm strip',
    sourceUrl:'https://physionet.org/content/ptb-xl/1.0.3/records500/00000/00017_hr.hea',
    credit:'Wagner et al., PTB-XL v1.0.3, record 00017_hr (doi:10.13026/kfzx-aw45). Original waveforms plotted by Synapse, 25 mm/s and 10 mm/mV.',
    license:'CC BY 4.0', licenseUrl:'https://creativecommons.org/licenses/by/4.0/'
  },
  'ecg-twelve': {
    url:'ecg-twelve', alt:'Twelve-lead ECG with a lead II rhythm strip and calibration marks',
    sourceUrl:'https://commons.wikimedia.org/wiki/File:12_lead_ECG.jpg',
    credit:'Peterhcharlton · Machine report hidden in the Synapse view', license:'CC BY 4.0', licenseUrl:'https://creativecommons.org/licenses/by/4.0/'
  }
};

export const bundledImageFiles={'chest-pa':'chest-pa.jpg','ecg-twelve':'ecg-twelve.jpg','ptb-xl-00017':'ptb-xl-00017.png'};

export function isPublicHttps(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

const requiredText = {alt:300,credit:500,license:150};
export function validQuestionImage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.url !== 'string') return false;
  return (Object.hasOwn(studyImages,value.url) || isPublicHttps(value.url))
    && Object.entries(requiredText).every(([key,max]) => typeof value[key] === 'string' && value[key].trim() && value[key].length <= max)
    && isPublicHttps(value.sourceUrl) && isPublicHttps(value.licenseUrl)
    && Object.keys(value).every(k=>['url','alt','sourceUrl','credit','license','licenseUrl'].includes(k));
}

export function parseImageLine(raw) {
  if (/^https?:\/\//i.test(raw)) throw new Error('Put the image URL and credit in a JSON object. See “Add images to a question”.');
  const image = Object.hasOwn(studyImages,raw) ? {...studyImages[raw]} : JSON.parse(raw);
  if (!validQuestionImage(image)) throw new Error('Supply a bundled image name or an image with a HTTPS URL, alt, sourceUrl, credit, license and licenseUrl.');
  return image;
}
