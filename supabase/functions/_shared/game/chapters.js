// 超章の構成(章 → 編)。ステージの chapter には編のIDが入る。開放はこの順
export const SUPER_PARTS = [
  { id: 'oceania', name: '超オセアニア', chapters: { x_au: 'オーストラリア', x_nz: 'ニュージーランド', x_pg: 'パプアニューギニア', x_fj: 'フィジー', x_sb: 'ソロモン諸島' } },
  { id: 'africa', name: '超アフリカ', chapters: { x_eg: 'エジプト', x_za: '南アフリカ', x_ng: 'ナイジェリア', x_ke: 'ケニア', x_ma: 'モロッコ' } },
  { id: 'samerica', name: '超南アメリカ', chapters: { x_br: 'ブラジル', x_ar: 'アルゼンチン', x_pe: 'ペルー', x_cl: 'チリ', x_co: 'コロンビア' } },
  { id: 'europe', name: '超ヨーロッパ', chapters: { x_gb: 'イギリス', x_fr: 'フランス', x_de: 'ドイツ', x_it: 'イタリア', x_es: 'スペイン' } },
  { id: 'asia', name: '超アジア', chapters: { x_cn: '中国', x_kr: '韓国', x_in: 'インド', x_th: 'タイ', x_id: 'インドネシア' } },
  { id: 'namerica', name: '超北アメリカ', chapters: { x_ca: 'カナダ', x_mx: 'メキシコ', x_cu: 'キューバ', x_jm: 'ジャマイカ', x_us: 'アメリカ' } },
];
export const superPartOf = chapter => SUPER_PARTS.find(p => Object.hasOwn(p.chapters, chapter))?.id;
export const SUPER_CHAPTERS = Object.assign({}, ...SUPER_PARTS.map(p => p.chapters));
