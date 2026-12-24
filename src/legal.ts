export const AUTHOR = 'Nitesh Kumar Kabi';

/** The notice shown in the simulator. DISCLAIMER.md holds the same words; a test keeps them alike. */
export const LEGAL: [title: string, text: string][] = [
  ['Author', `KSLV was conceived, designed and directed by ${AUTHOR}. © 2026 ${AUTHOR}. All rights reserved, except in third-party material, which stays under its own licence.`],
  ['Educational purpose', 'This is a personal, non-commercial project, made for education and demonstration only.'],
  ['Creative liberty', 'KSLV is a fictional rocket. The author has used creative liberty to simplify, change or invent dimensions, materials, procedures, performance, places, events and data. Nothing here is an accurate or official record of any real rocket, mission, organisation, person or dam. Any such resemblance is unintentional, except where a source is named.'],
  ['No affiliation', 'This project is independent. It is not affiliated with, sponsored by or endorsed by ISRO, DRDO, any government or public authority, the operators of Hirakud Dam, or the family or estate of Dr A. P. J. Abdul Kalam. His name is used only as a respectful tribute. Other names and trademarks belong to their owners and are used only to identify them.'],
  ['Sources', 'To the best of the author\'s knowledge, the content comes from publicly available sources, general engineering principles and the author\'s own assumptions. It is not intended to disclose any classified, confidential or restricted information.'],
  ['Not instructions', 'Nothing here is engineering, safety or legal advice, or an instruction to make, buy, store, test or launch a rocket, motor, propellant or explosive. These activities can cause death or serious injury and may need licences. Anyone who undertakes them must follow the law and work under qualified supervision.'],
  ['Not for judging the dam', 'The silt, depth, flood and load results for Hirakud Dam are simulated or estimated. They must not be used to judge the safety, condition or operation of the real dam, or for emergency decisions.'],
  ['No warranty', 'The simulator is provided "as is" and "as available", without warranties of any kind, express or implied, including accuracy, completeness and fitness for a purpose. Anyone who relies on it does so at their own risk.'],
  ['Limitation of liability', 'To the fullest extent permitted by law, the author is not liable for any loss, injury, damage or claim arising from the use of, or reliance on, this simulator or its content.'],
  ['Corrections', 'No offence, misrepresentation or infringement is intended. If you believe something here is wrong or should not be shown, please open an issue on the project\'s GitHub page. The author will review it in good faith and correct or remove it where appropriate.'],
];
export const ISSUES = 'https://github.com/nitesh-97/satellite-launch-vehicle-simulator/issues';

export const legalHtml = () => LEGAL.map(([title, text]) => `<h3>${title}</h3><p>${text}</p>`).join('');
