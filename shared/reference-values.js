// Names, units and adult intervals. The UI and MCP read this exact catalogue.
const paper='https://www.medschools.ac.uk/wp-content/uploads/2026/09/2026-AKT-Practice-paper-Part-2-final.pdf';
const guide='https://www.qub.ac.uk/sites/media/Media%2C1426783%2Csmxx.pdf';
export const referenceGroups=[
  {title:'Blood count',source:'MSC practice paper, pp. 19–21',url:paper+'#page=19',rows:[
    ['Haemoglobin','Male 130–175 · Female 115–150 g/L','Hb Hgb FBC anaemia'],
    ['White blood cells','4.0–11.0 × 10⁹/L','WBC WCC leucocytes FBC'],
    ['Neutrophils','2.0–7.5 × 10⁹/L','ANC FBC'],
    ['Eosinophils','0–0.4 × 10⁹/L','FBC'],
    ['Platelets','150–400 × 10⁹/L','PLT FBC']
  ]},
  {title:'Red cell indices',source:'MSCAA ranges, p. 13',url:guide+'#page=13',rows:[
    ['Mean cell volume','80–96 fL','MCV FBC'],
    ['Mean cell haemoglobin','27–33 pg','MCH FBC']
  ]},
  {title:'Coagulation',source:'MSC practice paper, p. 21',url:paper+'#page=21',rows:[
    ['Prothrombin time','10–12 s','PT clotting'],
    ['Activated partial thromboplastin time','22–41 s','APTT clotting'],
    ['Fibrinogen','1.5–4.0 g/L','clotting']
  ]},
  {title:'Renal and bone profile',source:'MSCAA ranges, p. 15',url:guide+'#page=15',rows:[
    ['Sodium','135–146 mmol/L','Na U&E electrolytes'],
    ['Potassium','3.5–5.3 mmol/L','K U&E electrolytes'],
    ['Chloride','95–106 mmol/L','Cl U&E electrolytes'],
    ['Serum bicarbonate','22–29 mmol/L','HCO3 U&E electrolytes'],
    ['Urea','2.5–7.8 mmol/L','U&E'],
    ['Creatinine','60–120 µmol/L','Cr U&E'],
    ['Calcium','2.2–2.6 mmol/L','Ca bone'],
    ['Magnesium','0.7–1.0 mmol/L','Mg bone'],
    ['Phosphate','0.8–1.5 mmol/L','PO4 bone']
  ]},
  {title:'Liver profile',source:'MSCAA ranges, p. 16',url:guide+'#page=16',rows:[
    ['Albumin','35–50 g/L','Alb LFT'],
    ['Bilirubin','<17 µmol/L','Bili LFT'],
    ['Alanine aminotransferase','10–50 IU/L','ALT LFT'],
    ['Aspartate aminotransferase','10–40 IU/L','AST LFT'],
    ['Alkaline phosphatase','25–115 IU/L','ALP LFT bone'],
    ['Gamma-glutamyl transferase','9–40 IU/L','GGT LFT']
  ]},
  {title:'Endocrinology',source:'MSCAA ranges, pp. 15–17',url:guide+'#page=17',rows:[
    ['Thyroid-stimulating hormone','0.3–4.2 mU/L','TSH thyroid TFT'],
    ['Free thyroxine','9–25 pmol/L','FT4 free T4 thyroid TFT'],
    ['Free triiodothyronine','4.0–7.2 pmol/L','FT3 free T3 thyroid TFT'],
    ['Cortisol at 09:00','200–700 nmol/L','morning adrenal'],
    ['Fasting glucose','3.0–6.0 mmol/L','blood glucose endocrine']
  ]},
  {title:'Arterial blood gases',source:'MSCAA ranges, p. 14',url:guide+'#page=14',rows:[
    ['Arterial pH','7.35–7.45','ABG'],
    ['Arterial oxygen tension (room air, sea level)','11–15 kPa','PaO2 PO2 ABG room air'],
    ['Arterial carbon dioxide tension','4.6–6.4 kPa','PaCO2 PCO2 ABG'],
    ['Arterial bicarbonate','22–30 mmol/L','HCO3 ABG'],
    ['Base excess','−2 to +2 mmol/L','BE ABG']
  ]},
  {title:'Inflammation and lactate',source:'MSC practice paper, pp. 22 and 47',url:paper+'#page=47',rows:[
    ['C-reactive protein','<5 mg/L','CRP'],
    ['Lactate','0.5–2.0 mmol/L','blood lactate']
  ]}
];
