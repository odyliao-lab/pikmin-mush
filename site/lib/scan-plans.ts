import {redistribute} from "./adaptive.mjs";
import { cityLandAllows, LAND_MASK_REVISION } from "./land-mask.mjs";

export type ScanRegion = {
  name: string;
  country: string;
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
};

export type ScanTarget = {
  country: string;
  city: string;
  lat: number;
  lng: number;
  regionIndex: number;
  pointIndex: number;
  cooldownS: number;
};

export type ScanConfig = {
  mode: "auto" | "custom";
  /** Global coverage is sparse and shifts every completed loop; precision is fixed 500m. */
  scanProfile: "global" | "precision";
  countryPacks: string[];
  radiusKm: number;
  gridStepM: number;
  dwellS: number;
  hopDelayS: number;
  cooldownS: number;
  loop: boolean;
  landMaskRevision?: string;
  /** Scheduled fleet only: evenly sample this many grid points per city each cycle. */
  allocationMode?: string;
  cityScores?: Record<string,number>;
  rotationSamplesPerCity?: number;
  rotationCitySampling?: { policy: 'berlin-3x-v1'; donorCountries: string[] };
  rotationCoverageTrial?: 'kansas-city-4km' | 'bangkok-outer-20261121';
  custom?: {
    latMin: number;
    latMax: number;
    lngMin: number;
    lngMax: number;
  };
};

type Center = [name: string, lat: number, lng: number];

const JAPAN: Center[] = [
  ["札幌 Sapporo",43.0618,141.3545],["仙台 Sendai",38.2682,140.8694],
  ["東京 Tokyo",35.6812,139.7671],["橫濱 Yokohama",35.4437,139.6380],
  ["新潟 Niigata",37.9161,139.0364],["金澤 Kanazawa",36.5613,136.6562],
  ["靜岡 Shizuoka",34.9756,138.3828],["名古屋 Nagoya",35.1815,136.9066],
  ["京都 Kyoto",35.0116,135.7681],["大阪 Osaka",34.6937,135.5023],
  ["神戶 Kobe",34.6901,135.1955],["岡山 Okayama",34.6551,133.9195],
  ["廣島 Hiroshima",34.3853,132.4553],["高松 Takamatsu",34.3428,134.0466],
  ["福岡 Fukuoka",33.5902,130.4017],["熊本 Kumamoto",32.8031,130.7079],
  ["鹿兒島 Kagoshima",31.5966,130.5571],["那霸 Naha",26.2124,127.6809],
];

const AUSTRALIA: Center[] = [
  ["雪梨 Sydney",-33.8688,151.2093],["墨爾本 Melbourne",-37.8136,144.9631],
  ["布里斯本 Brisbane",-27.4698,153.0251],["伯斯 Perth",-31.9523,115.8613],
  ["阿德雷德 Adelaide",-34.9285,138.6007],["坎培拉 Canberra",-35.2809,149.1300],
  ["黃金海岸 Gold Coast",-28.0167,153.4000],["紐卡索 Newcastle",-32.9283,151.7817],
  ["荷巴特 Hobart",-42.8821,147.3272],["達爾文 Darwin",-12.4634,130.8456],
  ["Sunshine Coast",-26.65682,153.07955],["Central Coast",-33.42979,151.37144],
  ["Geelong",-38.14711,144.36069],["Wollongong",-34.424,150.89345],
  ["Townsville",-19.26639,146.80569],["Cairns",-16.92366,145.76613],
  ["Toowoomba",-27.56056,151.95386],["Ballarat",-37.56622,143.84957],
];

const NEW_ZEALAND: Center[] = [
  ["奧克蘭 Auckland",-36.8509,174.7645],["威靈頓 Wellington",-41.2866,174.7756],
  ["基督城 Christchurch",-43.5321,172.6362],["漢密爾頓 Hamilton",-37.7870,175.2793],
  ["陶朗加 Tauranga",-37.6878,176.1651],["但尼丁 Dunedin",-45.8788,170.5028],
  ["北帕默斯頓 Palmerston North",-40.3523,175.6082],["皇后鎮 Queenstown",-45.0312,168.6626],
  ["New Plymouth",-39.06667,174.08333],["Hastings",-39.6381,176.84918],
  ["Rotorua",-38.13874,176.24516],["Invercargill",-46.4,168.35],
];

const INDIA: Center[] = [
  ["新德里 New Delhi",28.6139,77.2090],["孟買 Mumbai",19.0760,72.8777],
  ["班加羅爾 Bengaluru",12.9716,77.5946],["欽奈 Chennai",13.0827,80.2707],
  ["加爾各答 Kolkata",22.5726,88.3639],["海得拉巴 Hyderabad",17.3850,78.4867],
  ["艾哈邁達巴德 Ahmedabad",23.0225,72.5714],["浦那 Pune",18.5204,73.8567],
  ["斋浦爾 Jaipur",26.9124,75.7873],["蘇拉特 Surat",21.1702,72.8311],
  ["勒克瑙 Lucknow",26.8467,80.9462],["科欽 Kochi",9.9312,76.2673],
  ["Kanpur",26.46523,80.34975],["Nagpur",21.14631,79.08491],
  ["Coimbatore",11.00555,76.96612],["Indore",22.71792,75.8333],
  ["Vadodara",22.29941,73.20812],["Bhopal",23.25469,77.40289],
  ["Rasapūdipalem",17.73308,83.31622],["Patna",25.59408,85.13563],
  ["Kallakurichi",11.73379,78.95925],["Ludhiana",30.91204,75.85379],
  ["Nashik",19.99727,73.79096],["Madurai",9.919,78.11953],
  ["Tirunelveli",8.72742,77.6838],["Agra",27.18333,78.01667],
];

const SOUTH_KOREA: Center[] = [
  ["首爾 Seoul",37.5665,126.9780],["釜山 Busan",35.1796,129.0756],
  ["仁川 Incheon",37.4563,126.7052],["大邱 Daegu",35.8714,128.6014],
  ["大田 Daejeon",36.3504,127.3845],["光州 Gwangju",35.1595,126.8526],
  ["蔚山 Ulsan",35.5384,129.3114],["濟州 Jeju",33.4996,126.5312],
  ["水原 Suwon",37.27818,127.03164],["Changwon",35.22806,128.68111],
  ["Cheongju-si",36.63722,127.48972],["Cheonan",36.8065,127.1522],
  ["Jeonju",35.82483,127.14796],["Pohang",36.02917,129.36481],
  ["Gumi",36.1136,128.336],
];

const THAILAND: Center[] = [
  ["曼谷 Bangkok",13.7563,100.5018],["清邁 Chiang Mai",18.7883,98.9853],
  ["芭達雅 Pattaya",12.9236,100.8825],["普吉 Phuket",7.8804,98.3923],
  ["呵叻 Nakhon Ratchasima",14.9799,102.0978],["孔敬 Khon Kaen",16.4419,102.8350],
  ["合艾 Hat Yai",7.0084,100.4747],["烏隆他尼 Udon Thani",17.4138,102.7870],
  ["Chon Buri",13.3622,100.98345],["Nong Chok",13.85585,100.86216],
  ["Lampang",18.29232,99.49277],["Kabin Buri",13.95133,101.71739],
  ["Surat Thani",9.14011,99.33311],["Hua Hin",12.57065,99.95876],
];

const MALAYSIA: Center[] = [
  ["吉隆坡 Kuala Lumpur",3.1390,101.6869],["喬治市 George Town",5.4141,100.3288],
  ["新山 Johor Bahru",1.4927,103.7414],["怡保 Ipoh",4.5975,101.0901],
  ["馬六甲 Melaka",2.1896,102.2501],["古晉 Kuching",1.5533,110.3592],
  ["亞庇 Kota Kinabalu",5.9804,116.0735],["莎阿南 Shah Alam",3.0738,101.5183],
  ["Kota Bharu",6.12361,102.24333],["Kuantan",3.8077,103.326],
  ["Sungai Petani",5.647,100.48772],["Sandakan",5.8402,118.1179],
];

const SINGAPORE: Center[] = [
  ["新加坡 Singapore",1.3521,103.8198],
];

const INDONESIA: Center[] = [
  ["雅加達 Jakarta",-6.2088,106.8456],["泗水 Surabaya",-7.2575,112.7521],
  ["萬隆 Bandung",-6.9175,107.6191],["棉蘭 Medan",3.5952,98.6722],
  ["三寶壟 Semarang",-6.9667,110.4167],["日惹 Yogyakarta",-7.7956,110.3695],
  ["望加錫 Makassar",-5.1477,119.4327],["登巴薩 Denpasar",-8.6705,115.2126],
  ["Palembang",-2.91673,104.7458],["Batam",1.14937,104.02491],
  ["Jepara",-6.5924,110.671],["Pekanbaru",0.51667,101.44167],
  ["Bandar Lampung",-5.42917,105.26111],["Bogor",-6.59444,106.78917],
  ["Padang",-0.94924,100.35427],["Malang",-7.9797,112.6304],
  ["Samarinda",-0.49167,117.14583],
];

const PHILIPPINES: Center[] = [
  ["馬尼拉 Manila",14.5995,120.9842],["奎松市 Quezon City",14.6760,121.0437],
  ["宿霧 Cebu",10.3157,123.8854],["達沃 Davao",7.1907,125.4553],
  ["碧瑤 Baguio",16.4023,120.5960],["伊洛伊洛 Iloilo",10.7202,122.5621],
  ["卡加延德奧羅 Cagayan de Oro",8.4542,124.6319],["巴科洛德 Bacolod",10.6840,122.9563],
  ["Budta",7.20417,124.43972],["Zamboanga",6.91028,122.07389],
  ["General Santos",6.11278,125.17167],["Calamba",14.21167,121.16528],
  ["Angeles City",15.15,120.58333],["Tarlac City",15.48017,120.59794],
];

const VIETNAM: Center[] = [
  ["胡志明市 Ho Chi Minh City",10.8231,106.6297],["河內 Hanoi",21.0278,105.8342],
  ["峴港 Da Nang",16.0544,108.2022],["海防 Hai Phong",20.8449,106.6881],
  ["芹苴 Can Tho",10.0452,105.7469],["芽莊 Nha Trang",12.2388,109.1967],
  ["順化 Hue",16.4637,107.5909],["大叻 Da Lat",11.9404,108.4583],
  ["Thanh Hóa",19.8,105.76667],["Vinh",18.67337,105.69232],
  ["Qui Nhon",13.77648,109.22367],["Vũng Tàu",10.34599,107.08426],
  ["Rạch Giá",10.01245,105.08091],["Bắc Giang",21.27307,106.1946],
];

const BRAZIL: Center[] = [
  ["聖保羅 Sao Paulo",-23.5505,-46.6333],["里約熱內盧 Rio de Janeiro",-22.9068,-43.1729],
  ["巴西利亞 Brasilia",-15.7939,-47.8828],["薩爾瓦多 Salvador",-12.9777,-38.5016],
  ["福塔雷薩 Fortaleza",-3.7319,-38.5267],["貝洛奧里藏特 Belo Horizonte",-19.9167,-43.9345],
  ["瑪瑙斯 Manaus",-3.1190,-60.0217],["庫里奇巴 Curitiba",-25.4284,-49.2733],
  ["累西腓 Recife",-8.0476,-34.8770],["阿雷格里港 Porto Alegre",-30.0346,-51.2177],
  ["貝倫 Belem",-1.4558,-48.4902],["戈亞尼亞 Goiania",-16.6869,-49.2648],
  ["Maceió",-9.66583,-35.73528],["Campinas",-22.90556,-47.06083],
  ["São Luís",-2.52972,-44.30278],["Campo Grande",-20.44278,-54.64639],
  ["Natal",-5.795,-35.20944],["Teresina",-5.08917,-42.80194],
  ["Nova Iguaçu",-22.75917,-43.45111],["João Pessoa",-7.115,-34.86306],
  ["Sorocaba",-23.50167,-47.45806],["Uberlândia",-18.91861,-48.27722],
];

const ECUADOR: Center[] = [
  ["基多 Quito",-0.1807,-78.4678],["瓜亞基爾 Guayaquil",-2.1710,-79.9224],
  ["昆卡 Cuenca",-2.9001,-79.0059],["聖多明各 Santo Domingo",-0.2530,-79.1754],
  ["曼塔 Manta",-0.9677,-80.7089],["洛哈 Loja",-3.9931,-79.2042],
  ["Ambato",-1.24908,-78.61675],["Machala",-3.25886,-79.95876],
];

const ARGENTINA: Center[] = [
  ["布宜諾斯艾利斯 Buenos Aires",-34.6037,-58.3816],["科爾多瓦 Cordoba",-31.4201,-64.1888],
  ["羅薩里奧 Rosario",-32.9442,-60.6505],["門多薩 Mendoza",-32.8895,-68.8458],
  ["拉普拉塔 La Plata",-34.9215,-57.9545],["圖庫曼 Tucuman",-26.8083,-65.2176],
  ["馬德普拉塔 Mar del Plata",-38.0055,-57.5426],["薩爾塔 Salta",-24.7821,-65.4232],
  ["聖菲 Santa Fe",-31.6333,-60.7000],["內烏肯 Neuquen",-38.9516,-68.0591],
  ["Corrientes",-27.46784,-58.8344],["Bahía Blanca",-38.7176,-62.26545],
  ["Merlo",-34.66536,-58.72744],["San Salvador de Jujuy",-24.1928,-65.29342],
  ["Santiago del Estero",-27.80047,-64.26285],
];

const COLOMBIA: Center[] = [
  ["波哥大 Bogota",4.7110,-74.0721],["麥德林 Medellin",6.2442,-75.5812],
  ["卡利 Cali",3.4516,-76.5320],["巴蘭基亞 Barranquilla",10.9685,-74.7813],
  ["卡塔赫納 Cartagena",10.3910,-75.4794],["布卡拉曼加 Bucaramanga",7.1193,-73.1227],
  ["佩雷拉 Pereira",4.8087,-75.6906],["聖瑪爾塔 Santa Marta",11.2408,-74.1990],
  ["Cúcuta",7.90745,-72.5049],["Ibagué",4.43573,-75.20289],
  ["Montería",8.75081,-75.87823],["Valledupar",10.46538,-73.2531],
];

const PERU: Center[] = [
  ["利馬 Lima",-12.0464,-77.0428],["阿雷基帕 Arequipa",-16.4090,-71.5375],
  ["特魯希略 Trujillo",-8.1116,-79.0288],["庫斯科 Cusco",-13.5319,-71.9675],
  ["奇克拉約 Chiclayo",-6.7714,-79.8409],["皮烏拉 Piura",-5.1783,-80.6549],
  ["伊基托斯 Iquitos",-3.7437,-73.2516],["萬卡約 Huancayo",-12.0651,-75.2049],
  ["Pucallpa",-8.37915,-74.55387],["Chimbote",-9.07508,-78.59373],
  ["Tacna",-18.01465,-70.25362],
];

const CHILE: Center[] = [
  ["聖地牙哥 Santiago",-33.4489,-70.6693],["瓦爾帕萊索 Valparaiso",-33.0472,-71.6127],
  ["康塞普西翁 Concepcion",-36.8201,-73.0444],["安托法加斯塔 Antofagasta",-23.6509,-70.3975],
  ["拉塞雷納 La Serena",-29.9027,-71.2519],["特木科 Temuco",-38.7359,-72.5904],
  ["蒙特港 Puerto Montt",-41.4693,-72.9424],["蓬塔阿雷納斯 Punta Arenas",-53.1638,-70.9171],
  ["Arica",-18.47552,-70.30058],["Rancagua",-34.1691,-70.74053],
  ["Iquique",-20.21326,-70.15027],["Talca",-35.4232,-71.64974],
];

const URUGUAY: Center[] = [
  ["蒙特維多 Montevideo",-34.9011,-56.1645],["薩爾托 Salto",-31.3833,-57.9667],
  ["派桑杜 Paysandu",-32.3214,-58.0756],["埃斯特角城 Punta del Este",-34.9698,-54.9515],
];

const PARAGUAY: Center[] = [
  ["亞松森 Asuncion",-25.2637,-57.5759],["東方市 Ciudad del Este",-25.5167,-54.6167],
  ["聖洛倫索 San Lorenzo",-25.3397,-57.5088],["恩卡納西翁 Encarnacion",-27.3306,-55.8667],
];

const BOLIVIA: Center[] = [
  ["拉巴斯 La Paz",-16.4897,-68.1193],["聖克魯斯 Santa Cruz",-17.7833,-63.1821],
  ["科恰班巴 Cochabamba",-17.4139,-66.1653],["蘇克雷 Sucre",-19.0196,-65.2619],
  ["奧魯羅 Oruro",-17.9647,-67.1060],
];

const VENEZUELA: Center[] = [
  ["卡拉卡斯 Caracas",10.4806,-66.9036],["馬拉開波 Maracaibo",10.6545,-71.6406],
  ["瓦倫西亞 Valencia",10.1620,-68.0077],["巴基西梅托 Barquisimeto",10.0678,-69.3474],
  ["馬拉凱 Maracay",10.2442,-67.6066],["圭亞那城 Ciudad Guayana",8.3663,-62.6497],
];

const SWEDEN: Center[] = [
  ["斯德哥爾摩 Stockholm",59.3293,18.0686],["哥德堡 Gothenburg",57.7089,11.9746],
  ["馬爾默 Malmo",55.6050,13.0038],["烏普薩拉 Uppsala",59.8586,17.6389],
  ["韋斯特羅斯 Vasteras",59.6099,16.5448],["厄勒布魯 Orebro",59.2753,15.2134],
  ["Linköping",58.41086,15.62157],["Umeå",63.82842,20.25972],
  ["Jönköping",57.78145,14.15618],
];

const NORWAY: Center[] = [
  ["奧斯陸 Oslo",59.9139,10.7522],["卑爾根 Bergen",60.3913,5.3221],
  ["特隆赫姆 Trondheim",63.4305,10.3951],["斯塔萬格 Stavanger",58.9700,5.7331],
  ["特羅姆瑟 Tromso",69.6492,18.9553],["克里斯蒂安桑 Kristiansand",58.1467,7.9956],
  ["Drammen",59.74389,10.20449],["Fredrikstad",59.2181,10.9298],
];

const DENMARK: Center[] = [
  ["哥本哈根 Copenhagen",55.6761,12.5683],["奧胡斯 Aarhus",56.1629,10.2039],
  ["奧登斯 Odense",55.4038,10.4024],["奧爾堡 Aalborg",57.0488,9.9217],
  ["埃斯比約 Esbjerg",55.4765,8.4594],
];

const FINLAND: Center[] = [
  ["赫爾辛基 Helsinki",60.1699,24.9384],["埃斯波 Espoo",60.2055,24.6559],
  ["坦佩雷 Tampere",61.4978,23.7610],["圖爾庫 Turku",60.4518,22.2666],
  ["奧盧 Oulu",65.0121,25.4651],["于韋斯屈萊 Jyvaskyla",62.2426,25.7473],
  ["Kuopio",62.89238,27.67703],["Lahti",60.98267,25.66151],
];

const ICELAND: Center[] = [
  ["雷克雅維克 Reykjavik",64.1466,-21.9426],["科帕沃于爾 Kopavogur",64.1110,-21.9087],
  ["哈布納菲厄澤 Hafnarfjordur",64.0671,-21.9547],["阿克雷里 Akureyri",65.6885,-18.1262],
];

const UAE: Center[] = [
  ["杜拜 Dubai",25.2048,55.2708],["阿布達比 Abu Dhabi",24.4539,54.3773],
  ["沙迦 Sharjah",25.3463,55.4209],["艾因 Al Ain",24.1302,55.8023],
];

const SAUDI_ARABIA: Center[] = [
  ["利雅德 Riyadh",24.7136,46.6753],["吉達 Jeddah",21.4858,39.1925],
  ["麥加 Mecca",21.3891,39.8579],["麥地那 Medina",24.5247,39.5692],
  ["達曼 Dammam",26.4207,50.0888],
];

const ISRAEL: Center[] = [
  ["特拉維夫 Tel Aviv",32.0853,34.7818],["耶路撒冷 Jerusalem",31.7683,35.2137],
  ["海法 Haifa",32.7940,34.9896],["貝爾謝巴 Beer Sheva",31.2520,34.7915],
];

const JORDAN: Center[] = [
  ["安曼 Amman",31.9539,35.9106],["扎爾卡 Zarqa",32.0728,36.0880],
  ["伊爾比德 Irbid",32.5568,35.8469],["亞喀巴 Aqaba",29.5321,35.0063],
];

const QATAR: Center[] = [
  ["杜哈 Doha",25.2854,51.5310],["賴揚 Al Rayyan",25.2919,51.4244],
  ["沃克拉 Al Wakrah",25.1659,51.5976],
];

const GERMANY: Center[] = [
  ["柏林 Berlin",52.5200,13.4050],["漢堡 Hamburg",53.5511,9.9937],
  ["慕尼黑 Munich",48.1351,11.5820],["科隆 Cologne",50.9375,6.9603],
  ["法蘭克福 Frankfurt",50.1109,8.6821],["萊比錫 Leipzig",51.3397,12.3731],
  ["杜塞道夫 Düsseldorf",51.22319,6.77927],["斯圖加特 Stuttgart",48.78232,9.17702],
  ["Dortmund",51.51494,7.466],["德勒斯登 Dresden",51.05089,13.73832],
  ["Bremen",53.07582,8.80717],["Nuremberg",49.45421,11.07752],
  ["Hannover",52.37052,9.73322],["Bielefeld",52.03333,8.53333],
];

const AUSTRIA: Center[] = [
  ["維也納 Vienna",48.2082,16.3738],["格拉茲 Graz",47.0707,15.4395],
  ["林茲 Linz",48.3069,14.2858],["薩爾斯堡 Salzburg",47.8095,13.0550],
  ["因斯布魯克 Innsbruck",47.2692,11.4041],
];

const SWITZERLAND: Center[] = [
  ["蘇黎世 Zurich",47.3769,8.5417],["日內瓦 Geneva",46.2044,6.1432],
  ["巴塞爾 Basel",47.5596,7.5886],["伯恩 Bern",46.9480,7.4474],
  ["洛桑 Lausanne",46.5197,6.6323],
];

const CZECHIA: Center[] = [
  ["布拉格 Prague",50.0755,14.4378],["布爾諾 Brno",49.1951,16.6068],
  ["俄斯特拉發 Ostrava",49.8209,18.2625],["比爾森 Plzen",49.7384,13.3736],
];

const POLAND: Center[] = [
  ["華沙 Warsaw",52.2297,21.0122],["克拉科夫 Krakow",50.0647,19.9450],
  ["羅茲 Lodz",51.7592,19.4560],["弗羅茨瓦夫 Wroclaw",51.1079,17.0385],
  ["波茲南 Poznan",52.4064,16.9252],["格但斯克 Gdansk",54.3520,18.6466],
  ["Szczecin",53.42894,14.55302],["Lublin",51.25058,22.57009],
  ["Bydgoszcz",53.1235,18.00762],["Białystok",53.13333,23.16433],
  ["Katowice",50.2597,19.02173],
];

const HUNGARY: Center[] = [
  ["布達佩斯 Budapest",47.4979,19.0402],["德布勒森 Debrecen",47.5316,21.6273],
  ["塞格德 Szeged",46.2530,20.1414],["米什科爾茨 Miskolc",48.1035,20.7784],
  ["佩奇 Pecs",46.0727,18.2323],
];

const ITALY: Center[] = [
  ["羅馬 Rome",41.9028,12.4964],["米蘭 Milan",45.4642,9.1900],
  ["拿坡里 Naples",40.8518,14.2681],["杜林 Turin",45.0703,7.6869],
  ["波隆那 Bologna",44.4949,11.3426],["佛羅倫斯 Florence",43.7696,11.2558],
  ["巴勒摩 Palermo",38.1157,13.3615],
  ["Genoa",44.40478,8.94439],["Bari",41.12066,16.86982],
  ["Catania",37.49223,15.07041],["Verona",45.43854,10.9938],
  ["Messina",38.19394,15.55256],["Padua",45.40797,11.88586],
];

const SPAIN: Center[] = [
  ["馬德里 Madrid",40.4168,-3.7038],["巴塞隆納 Barcelona",41.3874,2.1686],
  ["瓦倫西亞 Valencia",39.4699,-0.3763],["塞維亞 Seville",37.3891,-5.9845],
  ["薩拉戈薩 Zaragoza",41.6488,-0.8891],["馬拉加 Malaga",36.7213,-4.4214],
  ["Murcia",37.98704,-1.13004],["Palma",39.56939,2.65024],
  ["Las Palmas de Gran Canaria",28.10178,-15.41573],["Alicante",38.34517,-0.48149],
  ["Bilbao",43.26271,-2.92528],["Córdoba",37.89155,-4.77275],
];

const PORTUGAL: Center[] = [
  ["里斯本 Lisbon",38.7223,-9.1393],["波多 Porto",41.1579,-8.6291],
  ["布拉加 Braga",41.5454,-8.4265],["科英布拉 Coimbra",40.2033,-8.4103],
  ["法魯 Faro",37.0194,-7.9304],
  ["Leiria",39.74362,-8.80705],["Funchal",32.66568,-16.92547],
];

const GREECE: Center[] = [
  ["雅典 Athens",37.9838,23.7275],["塞薩洛尼基 Thessaloniki",40.6401,22.9444],
  ["帕特雷 Patras",38.2466,21.7346],["伊拉克利翁 Heraklion",35.3387,25.1442],
  ["拉里薩 Larissa",39.6390,22.4191],
  ["Volos",39.36923,22.94769],["Ioánnina",39.66341,20.85187],
  ["Tríkala",39.55493,21.76837],
];

const CROATIA: Center[] = [
  ["札格雷布 Zagreb",45.8150,15.9819],["斯普利特 Split",43.5081,16.4402],
  ["里耶卡 Rijeka",45.3271,14.4422],["奧西耶克 Osijek",45.5550,18.6955],
  ["杜布羅夫尼克 Dubrovnik",42.6507,18.0944],
];

const UNITED_KINGDOM: Center[] = [
  ["倫敦 London",51.5074,-0.1278],["伯明罕 Birmingham",52.4862,-1.8904],
  ["曼徹斯特 Manchester",53.4808,-2.2426],["利物浦 Liverpool",53.4084,-2.9916],
  ["里茲 Leeds",53.8008,-1.5491],["格拉斯哥 Glasgow",55.8642,-4.2518],
  ["愛丁堡 Edinburgh",55.9533,-3.1883],["布里斯托 Bristol",51.4545,-2.5879],
  ["紐卡索 Newcastle",54.9783,-1.6178],["貝爾法斯特 Belfast",54.5973,-5.9301],
  ["Sheffield",53.38297,-1.4659],["Cardiff",51.48,-3.18],
  ["Leicester",52.6386,-1.13169],["Nottingham",52.9536,-1.15047],
  ["Reading",51.45625,-0.97113],["Kingston upon Hull",53.7446,-0.33525],
  ["Preston",53.76282,-2.70452],
];

const FRANCE: Center[] = [
  ["巴黎 Paris",48.8566,2.3522],["馬賽 Marseille",43.2965,5.3698],
  ["里昂 Lyon",45.7640,4.8357],["土魯斯 Toulouse",43.6047,1.4442],
  ["尼斯 Nice",43.7102,7.2620],["南特 Nantes",47.2184,-1.5536],
  ["史特拉斯堡 Strasbourg",48.5734,7.7521],["蒙彼利埃 Montpellier",43.6108,3.8767],
  ["波爾多 Bordeaux",44.8378,-0.5792],["里爾 Lille",50.6292,3.0573],
  ["Rennes",48.11109,-1.67431],["Reims",49.26526,4.02853],
  ["Le Havre",49.49346,0.10785],["Saint-Étienne",45.43389,4.39],
  ["Toulon",43.12442,5.92836],["Angers",47.47156,-0.55202],
  ["Dijon",47.31344,5.01391],
];

const NETHERLANDS: Center[] = [
  ["阿姆斯特丹 Amsterdam",52.3676,4.9041],["鹿特丹 Rotterdam",51.9244,4.4777],
  ["海牙 The Hague",52.0705,4.3007],["烏特勒支 Utrecht",52.0907,5.1214],
  ["恩荷芬 Eindhoven",51.4416,5.4697],["格羅寧根 Groningen",53.2194,6.5665],
  ["Breda",51.58656,4.77596],["Nijmegen",51.8425,5.85278],
];

const BELGIUM: Center[] = [
  ["布魯塞爾 Brussels",50.8503,4.3517],["安特衛普 Antwerp",51.2194,4.4025],
  ["根特 Ghent",51.0543,3.7174],["布魯日 Bruges",51.2093,3.2247],
  ["列日 Liege",50.6326,5.5797],
];

const IRELAND: Center[] = [
  ["都柏林 Dublin",53.3498,-6.2603],["科克 Cork",51.8985,-8.4756],
  ["利默里克 Limerick",52.6638,-8.6267],["戈爾韋 Galway",53.2707,-9.0568],
  ["Waterford",52.25833,-7.11194],["Drogheda",53.71889,-6.34778],
];

const ROMANIA: Center[] = [
  ["布加勒斯特 Bucharest",44.4268,26.1025],["克盧日 Cluj-Napoca",46.7712,23.6236],
  ["蒂米什瓦拉 Timisoara",45.7489,21.2087],["雅西 Iasi",47.1585,27.6014],
  ["康斯坦察 Constanta",44.1598,28.6348],["布拉索夫 Brasov",45.6427,25.5887],
  ["Craiova",44.31667,23.8],["Galaţi",45.43687,28.05028],
  ["Târgu Mureş",46.54245,24.55747],
];

const BULGARIA: Center[] = [
  ["索菲亞 Sofia",42.6977,23.3219],["普羅夫迪夫 Plovdiv",42.1354,24.7453],
  ["瓦爾納 Varna",43.2141,27.9147],["布爾加斯 Burgas",42.5048,27.4626],
];

const SERBIA: Center[] = [
  ["貝爾格勒 Belgrade",44.7866,20.4489],["諾維薩德 Novi Sad",45.2671,19.8335],
  ["尼什 Nis",43.3209,21.8958],["克拉古耶瓦茨 Kragujevac",44.0128,20.9114],
];

const SLOVAKIA: Center[] = [
  ["布拉提斯拉瓦 Bratislava",48.1486,17.1077],["科希策 Kosice",48.7164,21.2611],
  ["普雷紹夫 Presov",48.9984,21.2396],["日利納 Zilina",49.2231,18.7394],
];

const SLOVENIA: Center[] = [
  ["盧比安納 Ljubljana",46.0569,14.5058],["馬里博爾 Maribor",46.5547,15.6459],
  ["采列 Celje",46.2397,15.2677],["科佩爾 Koper",45.5481,13.7302],
];

const EGYPT: Center[] = [
  ["開羅 Cairo",30.0444,31.2357],["亞歷山卓 Alexandria",31.2001,29.9187],
  ["吉薩 Giza",30.0131,31.2089],["塞得港 Port Said",31.2653,32.3019],
  ["路克索 Luxor",25.6872,32.6396],["亞斯文 Aswan",24.0889,32.8998],
];

const MOROCCO: Center[] = [
  ["卡薩布蘭卡 Casablanca",33.5731,-7.5898],["拉巴特 Rabat",34.0209,-6.8416],
  ["馬拉喀什 Marrakech",31.6295,-7.9811],["非斯 Fes",34.0181,-5.0078],
  ["丹吉爾 Tangier",35.7595,-5.8340],["阿加迪爾 Agadir",30.4278,-9.5981],
  ["Meknes",33.89352,-5.54727],["Oujda",34.68139,-1.90858],
];

const ALGERIA: Center[] = [
  ["阿爾及爾 Algiers",36.7538,3.0588],["奧蘭 Oran",35.6971,-0.6308],
  ["君士坦丁 Constantine",36.3650,6.6147],["安納巴 Annaba",36.9000,7.7667],
  ["塞提夫 Setif",36.1900,5.4100],
];

const TUNISIA: Center[] = [
  ["突尼斯 Tunis",36.8065,10.1815],["斯法克斯 Sfax",34.7406,10.7603],
  ["蘇塞 Sousse",35.8256,10.6369],["凱魯萬 Kairouan",35.6781,10.0963],
  ["比塞大 Bizerte",37.2744,9.8739],
];

const GUATEMALA: Center[] = [
  ["瓜地馬拉市 Guatemala City",14.6349,-90.5069],
  ["克薩爾特南戈 Quetzaltenango",14.8347,-91.5181],
  ["埃斯昆特拉 Escuintla",14.3050,-90.7850],["安地瓜 Antigua",14.5586,-90.7295],
  ["Cobán",15.47025,-90.37455],["Jalapa",14.63542,-89.99112],
];

const HONDURAS: Center[] = [
  ["德古西加巴 Tegucigalpa",14.0723,-87.1921],
  ["聖佩德羅蘇拉 San Pedro Sula",15.5007,-88.0330],
  ["拉塞瓦 La Ceiba",15.7703,-86.7919],["喬洛馬 Choloma",15.6144,-87.9530],
];

const EL_SALVADOR: Center[] = [
  ["聖薩爾瓦多 San Salvador",13.6929,-89.2182],["聖安娜 Santa Ana",13.9942,-89.5597],
  ["聖米格爾 San Miguel",13.4833,-88.1833],["聖塔特克拉 Santa Tecla",13.6769,-89.2797],
];

const NICARAGUA: Center[] = [
  ["馬拿瓜 Managua",12.1140,-86.2362],["雷昂 Leon",12.4379,-86.8780],
  ["格拉納達 Granada",11.9344,-85.9560],["馬薩亞 Masaya",11.9744,-86.0942],
];

const COSTA_RICA: Center[] = [
  ["聖荷西 San Jose",9.9281,-84.0907],["阿拉胡埃拉 Alajuela",10.0163,-84.2116],
  ["埃雷迪亞 Heredia",10.0024,-84.1165],["卡塔戈 Cartago",9.8644,-83.9194],
  ["利韋里亞 Liberia",10.6346,-85.4400],
  ["Limón",9.99074,-83.03596],
];

const PANAMA: Center[] = [
  ["巴拿馬市 Panama City",8.9824,-79.5199],["科隆 Colon",9.3547,-79.9001],
  ["戴維 David",8.4273,-82.4309],["聖地牙哥 Santiago",8.1004,-80.9830],
  ["奇特雷 Chitre",7.9608,-80.4297],
];

const MEXICO: Center[] = [
  ["墨西哥城 Mexico City",19.4326,-99.1332],["瓜達拉哈拉 Guadalajara",20.6597,-103.3496],
  ["蒙特雷 Monterrey",25.6866,-100.3161],["普埃布拉 Puebla",19.0414,-98.2063],
  ["提華納 Tijuana",32.5149,-117.0382],["萊昂 Leon",21.1220,-101.6840],
  ["克雷塔羅 Queretaro",20.5888,-100.3899],["梅里達 Merida",20.9674,-89.5926],
  ["坎昆 Cancun",21.1619,-86.8515],["托盧卡 Toluca",19.2826,-99.6557],
  ["Mexicali",32.62781,-115.45446],["Chihuahua",28.63528,-106.08889],
  ["Hermosillo",29.08874,-110.96677],["Culiacán",24.80209,-107.39421],
  ["Morelia",19.70078,-101.18443],["Torreón",25.54389,-103.41898],
  ["San Luis Potosí",22.15234,-100.97135],["Aguascalientes",21.88262,-102.2843],
  ["Saltillo",25.42595,-100.97963],
];

const BELIZE: Center[] = [
  ["貝里斯市 Belize City",17.5046,-88.1962],["貝爾莫潘 Belmopan",17.2510,-88.7590],
];

const USA_EAST: Center[] = [
  ["紐約 New York",40.7128,-74.0060],["波士頓 Boston",42.3601,-71.0589],
  ["費城 Philadelphia",39.9526,-75.1652],["華盛頓 Washington DC",38.9072,-77.0369],
  ["巴爾的摩 Baltimore",39.2904,-76.6122],["邁阿密 Miami",25.7617,-80.1918],
  ["奧蘭多 Orlando",28.5383,-81.3792],["亞特蘭大 Atlanta",33.7490,-84.3880],
  ["夏洛特 Charlotte",35.2271,-80.8431],["洛利 Raleigh",35.7796,-78.6382],
  ["匹茲堡 Pittsburgh",40.4406,-79.9959],["水牛城 Buffalo",42.8864,-78.8784],
  ["Jacksonville",30.33218,-81.65565],["Columbus",39.96118,-82.99879],
  ["Indianapolis",39.76838,-86.15804],["底特律 Detroit",42.33143,-83.04575],
  ["Louisville",38.25424,-85.75941],["Virginia Beach",36.85293,-75.97799],
  ["Tampa",27.94752,-82.45843],["克里夫蘭 Cleveland",41.4995,-81.69541],
  ["Lexington",37.98869,-84.47772],["Cincinnati",39.12711,-84.51439],
  ["Meads",38.41258,-82.70905],["Greensboro",36.07264,-79.79198],
];

const USA_CENTRAL: Center[] = [
  ["芝加哥 Chicago",41.8781,-87.6298],["休士頓 Houston",29.7604,-95.3698],
  ["達拉斯 Dallas",32.7767,-96.7970],["奧斯汀 Austin",30.2672,-97.7431],
  ["聖安東尼奧 San Antonio",29.4241,-98.4936],["明尼亞波利斯 Minneapolis",44.9778,-93.2650],
  ["聖路易 St Louis",38.6270,-90.1994],["堪薩斯城 Kansas City",39.0997,-94.5786],
  ["丹佛 Denver",39.7392,-104.9903],["奧克拉荷馬市 Oklahoma City",35.4676,-97.5164],
  ["紐奧良 New Orleans",29.9511,-90.0715],["密爾瓦基 Milwaukee",43.0389,-87.9065],
  ["Fort Worth",32.72541,-97.32085],["納許維爾 Nashville",36.16589,-86.78444],
  ["El Paso",31.75872,-106.48693],["Memphis",35.14953,-90.04898],
  ["Albuquerque",35.08449,-106.65114],["Omaha",41.25626,-95.94043],
  ["Colorado Springs",38.83388,-104.82136],["Tulsa",36.15398,-95.99277],
  ["Wichita",37.69224,-97.33754],["Corpus Christi",27.80058,-97.39638],
  ["Lincoln",40.8,-96.66696],
];

const USA_WEST: Center[] = [
  ["洛杉磯 Los Angeles",34.0522,-118.2437],["舊金山 San Francisco",37.7749,-122.4194],
  ["聖地牙哥 San Diego",32.7157,-117.1611],["西雅圖 Seattle",47.6062,-122.3321],
  ["波特蘭 Portland",45.5152,-122.6784],["拉斯維加斯 Las Vegas",36.1699,-115.1398],
  ["鳳凰城 Phoenix",33.4484,-112.0740],["鹽湖城 Salt Lake City",40.7608,-111.8910],
  ["沙加緬度 Sacramento",38.5816,-121.4944],["聖荷西 San Jose",37.3382,-121.8863],
  ["檀香山 Honolulu",21.3099,-157.8581],["安克拉治 Anchorage",61.2181,-149.9003],
  ["Tucson",32.22174,-110.92648],["Fresno",36.74773,-119.77237],
  ["Long Beach",33.76696,-118.18923],["Bakersfield",35.37329,-119.01871],
  ["Riverside",33.95335,-117.39616],["Stockton",37.9577,-121.29078],
  ["Reno",39.52963,-119.8138],["Irvine",33.66946,-117.82311],
  ["Spokane",47.65966,-117.42908],["Tacoma",47.25288,-122.44429],
  ["Modesto",37.6391,-120.99688],["Oxnard",34.1975,-119.17705],
];

const TAIWAN: Center[] = [
  ["台北 Taipei",25.0330,121.5654],["新北 New Taipei",25.0120,121.4657],
  ["桃園 Taoyuan",24.9936,121.3010],["台中 Taichung",24.1477,120.6736],
  ["台南 Tainan",22.9997,120.2270],["高雄 Kaohsiung",22.6273,120.3014],
  ["新竹 Hsinchu",24.8138,120.9675],["花蓮 Hualien",23.9871,121.6015],
];

const CANADA: Center[] = [
  ["多倫多 Toronto",43.6532,-79.3832],["蒙特婁 Montreal",45.5019,-73.5674],
  ["溫哥華 Vancouver",49.2827,-123.1207],["卡加利 Calgary",51.0447,-114.0719],
  ["渥太華 Ottawa",45.4215,-75.6972],["艾德蒙頓 Edmonton",53.5461,-113.4938],
  ["魁北克市 Quebec City",46.8139,-71.2080],["溫尼伯 Winnipeg",49.8951,-97.1384],
  ["Hamilton",43.25011,-79.84963],["哈利法克斯 Halifax",44.64269,-63.57688],
  ["London",42.98339,-81.23304],["維多利亞 Victoria",48.4359,-123.35155],
  ["Saskatoon",52.13238,-106.66892],["Kitchener",43.42537,-80.5112],
  ["Regina",50.45008,-104.6178],["Oshawa",43.90012,-78.84957],
];
// Successful local feasibility samples, 2026-10-30. These are city centres,
// not a claim of nationwide coverage or higher large-mushroom probability.
const UKRAINE: Center[] = [
  ["基輔 Kyiv",50.4501,30.5234],["利維夫 Lviv",49.8397,24.0297],
];
const KENYA: Center[] = [["奈洛比 Nairobi",-1.2921,36.8219],
  ["Kakamega",0.28422,34.75229],["Mombasa",-4.05466,39.66359],
];
// GeoNames cities15000, WGS84, CC BY 4.0; see docs/GLOBAL_LAND_REGIONS.md.
const SOUTH_AFRICA: Center[] = [
  ["開普敦 Cape Town",-33.9249,18.4241],["約翰尼斯堡 Johannesburg",-26.2041,28.0473],
  ["普勒托利亞 Pretoria",-25.74486,28.18783],["德班 Durban",-29.8579,31.0292],
  ["吉貝哈 Gqeberha",-33.96109,25.61494],["布隆方丹 Bloemfontein",-29.12107,26.214],
  ["Soshanguve",-25.47288,28.09919],["Pietermaritzburg",-29.61679,30.39278],
  ["Evaton",-26.53333,27.85],["East London",-33.01529,27.91162],
  ["Welkom",-27.97742,26.73506],
];
const NAMIBIA: Center[] = [["溫荷克 Windhoek",-22.55941,17.08323],
  ["鯨灣港 Walvis Bay",-22.9575,14.50528],["斯瓦科普蒙德 Swakopmund",-22.67842,14.52663]];
const BOTSWANA: Center[] = [["嘉柏隆里 Gaborone",-24.65451,25.90859],["法蘭西斯敦 Francistown",-21.17,27.50778]];
const LESOTHO: Center[] = [["馬塞魯 Maseru",-29.31667,27.48333]];
const ESWATINI: Center[] = [["墨巴本 Mbabane",-26.31667,31.13333],["曼齊尼 Manzini",-26.49884,31.38004]];
const ZIMBABWE: Center[] = [["哈拉雷 Harare",-17.82772,31.05337],["布拉瓦約 Bulawayo",-20.15,28.58333]];
const ZAMBIA: Center[] = [["路沙卡 Lusaka",-15.40669,28.28713],["恩多拉 Ndola",-12.95867,28.63659],
  ["基特韋 Kitwe",-12.80243,28.21323],["李文斯頓 Livingstone",-17.84194,25.85425]];
const MOZAMBIQUE: Center[] = [["馬布多 Maputo",-25.96553,32.58322],["貝拉 Beira",-19.84361,34.83889],
  ["楠普拉 Nampula",-15.11646,39.2666]];

// 國家目錄是擴充的唯一入口。新增歐美國家時只需要加入一個定義，
// 排程器、後台選項與 Agent 區域偏好都會自動沿用。
export const COUNTRY_PACK_CATALOG = [
  { id: "tw", name: "台灣", region: "亞洲", cities: TAIWAN },
  { id: "jp", name: "日本", region: "亞洲", cities: JAPAN },
  { id: "in", name: "印度", region: "亞洲", cities: INDIA },
  { id: "kr", name: "韓國", region: "亞洲", cities: SOUTH_KOREA },
  { id: "th", name: "泰國", region: "亞洲", cities: THAILAND },
  { id: "my", name: "馬來西亞", region: "亞洲", cities: MALAYSIA },
  { id: "sg", name: "新加坡", region: "亞洲", cities: SINGAPORE },
  { id: "id", name: "印尼", region: "亞洲", cities: INDONESIA },
  { id: "ph", name: "菲律賓", region: "亞洲", cities: PHILIPPINES },
  { id: "vn", name: "越南", region: "亞洲", cities: VIETNAM },
  { id: "au", name: "澳洲", region: "大洋洲", cities: AUSTRALIA },
  { id: "nz", name: "紐西蘭", region: "大洋洲", cities: NEW_ZEALAND },
  { id: "br", name: "巴西", region: "南美洲", cities: BRAZIL },
  { id: "ec", name: "厄瓜多", region: "南美洲", cities: ECUADOR },
  { id: "ar", name: "阿根廷", region: "南美洲", cities: ARGENTINA },
  { id: "co", name: "哥倫比亞", region: "南美洲", cities: COLOMBIA },
  { id: "pe", name: "秘魯", region: "南美洲", cities: PERU },
  { id: "cl", name: "智利", region: "南美洲", cities: CHILE },
  { id: "uy", name: "烏拉圭", region: "南美洲", cities: URUGUAY },
  { id: "py", name: "巴拉圭", region: "南美洲", cities: PARAGUAY },
  { id: "bo", name: "玻利維亞", region: "南美洲", cities: BOLIVIA },
  { id: "ve", name: "委內瑞拉", region: "南美洲", cities: VENEZUELA },
  { id: "se", name: "瑞典", region: "北歐", cities: SWEDEN },
  { id: "no", name: "挪威", region: "北歐", cities: NORWAY },
  { id: "dk", name: "丹麥", region: "北歐", cities: DENMARK },
  { id: "fi", name: "芬蘭", region: "北歐", cities: FINLAND },
  { id: "is", name: "冰島", region: "北歐", cities: ICELAND },
  { id: "ae", name: "阿拉伯聯合大公國", region: "中東", cities: UAE },
  { id: "sa", name: "沙烏地阿拉伯", region: "中東", cities: SAUDI_ARABIA },
  { id: "il", name: "以色列", region: "中東", cities: ISRAEL },
  { id: "jo", name: "約旦", region: "中東", cities: JORDAN },
  { id: "qa", name: "卡達", region: "中東", cities: QATAR },
  { id: "de", name: "德國", region: "中歐", cities: GERMANY },
  { id: "at", name: "奧地利", region: "中歐", cities: AUSTRIA },
  { id: "ch", name: "瑞士", region: "中歐", cities: SWITZERLAND },
  { id: "cz", name: "捷克", region: "中歐", cities: CZECHIA },
  { id: "pl", name: "波蘭", region: "中歐", cities: POLAND },
  { id: "hu", name: "匈牙利", region: "中歐", cities: HUNGARY },
  { id: "it", name: "義大利", region: "南歐", cities: ITALY },
  { id: "es", name: "西班牙", region: "南歐", cities: SPAIN },
  { id: "pt", name: "葡萄牙", region: "南歐", cities: PORTUGAL },
  { id: "gr", name: "希臘", region: "南歐", cities: GREECE },
  { id: "hr", name: "克羅埃西亞", region: "南歐", cities: CROATIA },
  { id: "gb", name: "英國", region: "西歐", cities: UNITED_KINGDOM },
  { id: "fr", name: "法國", region: "西歐", cities: FRANCE },
  { id: "nl", name: "荷蘭", region: "西歐", cities: NETHERLANDS },
  { id: "be", name: "比利時", region: "西歐", cities: BELGIUM },
  { id: "ie", name: "愛爾蘭", region: "西歐", cities: IRELAND },
  { id: "ro", name: "羅馬尼亞", region: "東歐", cities: ROMANIA },
  { id: "bg", name: "保加利亞", region: "東歐", cities: BULGARIA },
  { id: "rs", name: "塞爾維亞", region: "東歐", cities: SERBIA },
  { id: "sk", name: "斯洛伐克", region: "東歐", cities: SLOVAKIA },
  { id: "si", name: "斯洛維尼亞", region: "東歐", cities: SLOVENIA },
  { id: "eg", name: "埃及", region: "北非", cities: EGYPT },
  { id: "ma", name: "摩洛哥", region: "北非", cities: MOROCCO },
  { id: "dz", name: "阿爾及利亞", region: "北非", cities: ALGERIA },
  { id: "tn", name: "突尼西亞", region: "北非", cities: TUNISIA },
  { id: "ua", name: "烏克蘭", region: "東歐", cities: UKRAINE },
  { id: "ke", name: "肯亞", region: "東非", cities: KENYA },
  { id: "za", name: "南非", region: "南部非洲", cities: SOUTH_AFRICA },
  { id: "na", name: "納米比亞", region: "南部非洲", cities: NAMIBIA },
  { id: "bw", name: "波札那", region: "南部非洲", cities: BOTSWANA },
  { id: "ls", name: "賴索托", region: "南部非洲", cities: LESOTHO },
  { id: "sz", name: "史瓦帝尼", region: "南部非洲", cities: ESWATINI },
  { id: "zw", name: "辛巴威", region: "南部非洲擴展", cities: ZIMBABWE },
  { id: "zm", name: "尚比亞", region: "南部非洲擴展", cities: ZAMBIA },
  { id: "mz", name: "莫三比克", region: "南部非洲擴展", cities: MOZAMBIQUE },
  { id: "gt", name: "瓜地馬拉", region: "中美洲", cities: GUATEMALA },
  { id: "hn", name: "宏都拉斯", region: "中美洲", cities: HONDURAS },
  { id: "sv", name: "薩爾瓦多", region: "中美洲", cities: EL_SALVADOR },
  { id: "ni", name: "尼加拉瓜", region: "中美洲", cities: NICARAGUA },
  { id: "cr", name: "哥斯大黎加", region: "中美洲", cities: COSTA_RICA },
  { id: "pa", name: "巴拿馬", region: "中美洲", cities: PANAMA },
  { id: "mx", name: "墨西哥", region: "中美洲", cities: MEXICO },
  { id: "bz", name: "貝里斯", region: "中美洲", cities: BELIZE },
  { id: "us-east", name: "美國東部", region: "北美洲", cities: USA_EAST },
  { id: "us-central", name: "美國中部", region: "北美洲", cities: USA_CENTRAL },
  { id: "us-west", name: "美國西部", region: "北美洲", cities: USA_WEST },
  { id: "ca", name: "加拿大", region: "北美洲", cities: CANADA },
  { id: "kh", name: "柬埔寨", region: "亞洲", cities: [
  ["金邊 Phnom Penh",11.56245,104.91601],["Takeo",10.99081,104.78498],
  ["Siem Reap",13.36179,103.86056],["Battambang",13.10271,103.19822],
  ] as Center[] },
  { id: "la", name: "寮國", region: "亞洲", cities: [
  ["永珍 Vientiane",17.96667,102.6],["Savannakhet",16.5703,104.7622],
  ["Thakhèk",17.41027,104.83068],
  ] as Center[] },
  { id: "lk", name: "斯里蘭卡", region: "亞洲", cities: [
  ["Colombo",6.93548,79.84868],["Jaffna",9.66845,80.00742],
  ["Kandy",7.2906,80.6336],["Trincomalee",8.5778,81.2289],
  ["Kalmunai",7.40902,81.83472],
  ] as Center[] },
  { id: "bd", name: "孟加拉", region: "亞洲", cities: [
  ["達卡 Dhaka",23.7104,90.40744],["Chattogram",22.3384,91.83168],
  ["Gazipur",23.99844,90.42234],["Khulna",22.80979,89.56439],
  ["Rangpur",25.74664,89.25166],["Rajshahi",24.374,88.60114],
  ] as Center[] },
  { id: "np", name: "尼泊爾", region: "亞洲", cities: [
  ["加德滿都 Kathmandu",27.70169,85.3206],["Pokhara",28.26689,83.96851],
  ["Bharatpur",27.68027,84.43647],["Birgañj",27.01736,84.88047],
  ] as Center[] },
  { id: "lt", name: "立陶宛", region: "東歐", cities: [
  ["維爾紐斯 Vilnius",54.68916,25.2798],["Kaunas",54.90156,23.90909],
  ["Klaipėda",55.7068,21.13912],["Šiauliai",55.93333,23.31667],
  ] as Center[] },
  { id: "lv", name: "拉脫維亞", region: "東歐", cities: [
  ["里加 Riga",56.946,24.10589],["Daugavpils",55.88333,26.53333],
  ["Liepāja",56.50474,21.01085],
  ] as Center[] },
  { id: "ee", name: "愛沙尼亞", region: "東歐", cities: [
  ["塔林 Tallinn",59.43696,24.75353],["Tartu",58.38062,26.72509],
  ["Narva",59.37722,28.19028],
  ] as Center[] },
  { id: "lu", name: "盧森堡", region: "西歐", cities: [
  ["Luxembourg",49.60982,6.13268],
  ] as Center[] },
  { id: "mt", name: "馬爾他", region: "南歐", cities: [
  ["San Pawl il-Baħar",35.95064,14.41561],
  ] as Center[] },
  { id: "cy", name: "賽普勒斯", region: "南歐", cities: [
  ["Nicosia",35.17284,33.35397],["Limassol",34.68406,33.03794],
  ["Larnaca",34.9221,33.62794],
  ] as Center[] },
  { id: "do", name: "多明尼加", region: "加勒比海", cities: [
  ["聖多明哥 Santo Domingo",18.47186,-69.89232],["Santiago de los Caballeros",19.45036,-70.69085],
  ["San Pedro de Macorís",18.4539,-69.30864],["La Romana",18.42332,-68.96635],
  ["Puerto Plata",19.79344,-70.6884],
  ] as Center[] },
  { id: "jm", name: "牙買加", region: "加勒比海", cities: [
  ["金斯敦 Kingston",17.99702,-76.79358],["Montego Bay",18.47116,-77.91883],
  ["Mandeville",18.04168,-77.50714],
  ] as Center[] },
  { id: "pr", name: "波多黎各", region: "加勒比海", cities: [
  ["聖胡安 San Juan",18.46633,-66.10572],["Ponce",18.01031,-66.62398],
  ["Arecibo",18.47245,-66.71573],
  ] as Center[] },
] as const;

export const COUNTRY_PACKS: Record<string, Center[]> = Object.fromEntries(
  COUNTRY_PACK_CATALOG.flatMap((pack) => [
    [pack.name, pack.cities],
    [pack.id, pack.cities],
  ]),
);

export const COUNTRY_PACK_LABELS = COUNTRY_PACK_CATALOG.map(
  ({ id, name, region, cities }) => ({ id, name, region, count: cities.length }),
);

function finite(value: unknown, label: string) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} 必須是數字`);
  return number;
}

function bounded(value: unknown, min: number, max: number, label: string) {
  const number = finite(value, label);
  if (number < min || number > max) {
    throw new Error(`${label} 必須介於 ${min} 到 ${max}`);
  }
  return number;
}

export function normalizeScanConfig(input: unknown): ScanConfig {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const mode = body.mode === "custom" ? "custom" : "auto";
  const customBody = (body.custom && typeof body.custom === "object" ?
    body.custom : {}) as Record<string, unknown>;
  const scanProfile = body.scanProfile === "precision" ? "precision" : "global";
  // A profile is deliberately authoritative.  It prevents an old saved 350m
  // setting from silently surviving a global redeploy, while keeping legacy
  // callers (which have no profile) compatible with their explicit spacing.
  const legacyStep = body.scanProfile == null ? body.gridStepM : undefined;
  const gridStepM = scanProfile === "precision" ? 500 :
    legacyStep == null ? 1000 : bounded(legacyStep, 100, 2000, "網格間距");
  const config: ScanConfig = {
    mode,
    scanProfile,
    countryPacks: Array.isArray(body.countryPacks) ? body.countryPacks.map(String) : [],
    // 2026-08-20：從市中心單點擴大到含郊區，預設半徑 2km→8km（上限 10km）。
    radiusKm: bounded(body.radiusKm ?? 8, 0.5, 10, "城市半徑"),
    // 全域預設 1km；精細模式固定 500m。兩種模式都仍受 native map-refresh
    // 回報約束，並不以縮短 dwellS 強迫更快跳點。
    gridStepM,
    dwellS: bounded(body.dwellS ?? 8, 3, 120, "每點等待"),
    hopDelayS: bounded(body.hopDelayS ?? 2, 0, 60, "跳點延遲"),
    // 2026-08-20：45→10，跨城市冷卻公式也拿掉距離加成（見下方 buildScanPlan
    // 的說明），跨城市現在真的固定等這麼多秒，不會因為距離遠而被拉長。
    cooldownS: bounded(body.cooldownS ?? 10, 0, 300, "跨城市冷卻"),
    loop: body.loop !== false,
    ...(mode === "auto" ? { landMaskRevision: LAND_MASK_REVISION } : {}),
    ...(body.rotationSamplesPerCity == null ? {} : {
      rotationSamplesPerCity: bounded(body.rotationSamplesPerCity, 1, 32, "每城輪替取樣點數"),
    }),
  };
  if (mode === "custom") {
    const latMin = bounded(customBody.latMin, -90, 90, "南界");
    const latMax = bounded(customBody.latMax, -90, 90, "北界");
    const lngMin = bounded(customBody.lngMin, -180, 180, "西界");
    const lngMax = bounded(customBody.lngMax, -180, 180, "東界");
    if (latMin > latMax || lngMin > lngMax) throw new Error("GPS 範圍上下界不正確");
    config.custom = { latMin, latMax, lngMin, lngMax };
  }
  if(config.rotationSamplesPerCity && body.cityScores && typeof body.cityScores==='object') {
    config.cityScores=Object.fromEntries(Object.entries(body.cityScores).filter(([,v])=>
      typeof v==='number' && Number.isFinite(v) && v>0).slice(0,1000)) as Record<string,number>;
  }
  const sampling=body.rotationCitySampling as Record<string,unknown>|undefined;
  if(mode==='auto' && sampling?.policy==='berlin-3x-v1' && Array.isArray(sampling.donorCountries)) {
    config.rotationCitySampling={policy:'berlin-3x-v1',donorCountries:
      sampling.donorCountries.filter((c):c is string=>typeof c==='string').slice(0,100)};
  }
  if (mode === 'auto' && scanProfile === 'global' && config.radiusKm === 3 &&
      config.rotationSamplesPerCity && body.rotationCoverageTrial === 'kansas-city-4km') {
    config.rotationCoverageTrial = 'kansas-city-4km';
  }
  if (mode === 'auto' && scanProfile === 'global' && config.rotationSamplesPerCity &&
      body.rotationCoverageTrial === 'bangkok-outer-20261121') {
    config.rotationCoverageTrial = 'bangkok-outer-20261121';
  }
  return config;
}

function centerRegion(name: string, country: string, lat: number, lng: number, radiusKm: number) {
  const dlat = radiusKm / 111.32;
  const dlng = radiusKm / (111.32 * Math.max(0.2, Math.abs(Math.cos(lat * Math.PI / 180))));
  return { name, country, latMin: lat - dlat, latMax: lat + dlat,
    lngMin: lng - dlng, lngMax: lng + dlng };
}

function center(region: ScanRegion) {
  return {
    lat: (region.latMin + region.latMax) / 2,
    lng: (region.lngMin + region.lngMax) / 2,
  };
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const radius = 6371;
  const dlat = (b.lat - a.lat) * Math.PI / 180;
  const dlng = (b.lng - a.lng) * Math.PI / 180;
  const x = Math.sin(dlat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
    Math.sin(dlng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function optimize(regions: ScanRegion[], start?: { lat: number; lng: number } | null) {
  const remaining = [...regions];
  const ordered: ScanRegion[] = [];
  let cursor = start ?? null;
  while (remaining.length) {
    let best = 0;
    if (cursor) {
      best = remaining.reduce((winner, region, index) =>
        distanceKm(cursor!, center(region)) < distanceKm(cursor!, center(remaining[winner]))
          ? index : winner, 0);
    }
    const [region] = remaining.splice(best, 1);
    ordered.push(region);
    cursor = center(region);
  }
  return ordered;
}

const GRID_PHASES: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.5, 0.5], [0.5, 0], [0, 0.5],
];

export function gridPhaseForCycle(cycle: number): readonly [number, number] {
  return GRID_PHASES[Math.max(0, Math.floor(cycle)) % GRID_PHASES.length];
}

function grid(region: ScanRegion, stepM: number, phase: readonly [number, number]) {
  const latCenter = (region.latMin + region.latMax) / 2;
  const latStep = stepM / 111_320;
  const lngStep = stepM / (111_320 * Math.max(0.2, Math.abs(Math.cos(latCenter * Math.PI / 180))));
  const shiftedAxis = (min: number, max: number, step: number, offset: number) => {
    // Start each loop half a cell over without crossing the requested region.
    // When a very small region has no shifted point, retain its centre.
    const values: number[] = [];
    for (let value = min + step * offset; value <= max + 1e-10; value += step) {
      values.push(Math.min(max, value));
    }
    return values.length ? values : [(min + max) / 2];
  };
  const lats = shiftedAxis(region.latMin, region.latMax, latStep, phase[0]);
  const baseLngs = shiftedAxis(region.lngMin, region.lngMax, lngStep, phase[1]);
  const points: Array<{ lat: number; lng: number }> = [];
  for (let row = 0; row < lats.length; row += 1) {
    const lat = lats[row];
    const lngs = [...baseLngs];
    if (row % 2) lngs.reverse();
    for (const lng of lngs) points.push({ lat, lng });
  }
  return points;
}

export function buildScanPlan(
  config: ScanConfig,
  currentLocation?: { lat: number; lng: number } | null,
  options: { cycle?: number } = {},
) {
  let regions: ScanRegion[] = [];
  if (config.mode === "custom" && config.custom) {
    regions = [{ name: "自訂區域", country: "", ...config.custom }];
  } else {
    for (const packValue of config.countryPacks) {
      const definition = COUNTRY_PACK_CATALOG.find((pack) =>
        pack.id === packValue || pack.name === packValue);
      if (!definition) continue;
      for (const [name, lat, lng] of definition.cities) {
        const radius = definition.id === 'us-central' && name === '堪薩斯城 Kansas City' &&
          config.rotationCoverageTrial === 'kansas-city-4km' ? 4 : config.radiusKm;
        regions.push(centerRegion(name, definition.name, lat, lng, radius));
      }
    }
  }
  const unique = new Map(regions.map((region) => [`${region.country}\0${region.name}`, region]));
  regions = optimize([...unique.values()], currentLocation);
  if (!regions.length) throw new Error("至少選擇一個國家城市包");

  const targets: ScanTarget[] = [];
  const cycle = Math.max(0, Math.floor(options.cycle ?? 0));
  const phase = config.scanProfile === "global" ? gridPhaseForCycle(cycle) : [0, 0] as const;
  let previous = currentLocation ?? null;
  // Filter BEFORE sparse sampling and Berlin weighting. A zero-land city is
  // explicit failure, never a fallback to an unverified city centre or sea.
  const grids=regions.map(region=> {
    const raw = grid(region,config.gridStepM,phase);
    if (config.mode === "custom") return raw;
    const allows = (p: {lat:number;lng:number}) => cityLandAllows(region.country,region.name,
      Number(p.lat.toFixed(7)),Number(p.lng.toFixed(7)));
    let land = raw.filter(allows);
    // A coarse phase can miss a narrow peninsula completely. Search the same
    // bounds at mask resolution only when empty; still admit verified land
    // cells only, keep the sparse budget, and never expand offshore/bounds.
    if (!land.length && config.gridStepM > 100) land = grid(region,100,phase).filter(allows);
    if (!land.length) throw new Error(`城市無可用陸地掃描點：${region.country}/${region.name}`);
    return land;
  });
  const limits=grids.map(points=>Math.min(points.length,config.rotationSamplesPerCity??points.length));
  const policy=config.rotationCitySampling;
  if(policy?.policy==='berlin-3x-v1' && config.rotationSamplesPerCity) {
    const berlin=regions.findIndex(r=>r.country==='德國' && r.name==='柏林 Berlin');
    const donors=regions.map((r,i)=>({r,i})).filter(({r,i})=>i!==berlin &&
      policy.donorCountries.includes(r.country)).sort((a,b)=>
      `${a.r.country}/${a.r.name}`.localeCompare(`${b.r.country}/${b.r.name}`)).map(x=>x.i);
    const desired=config.rotationSamplesPerCity*3,extra=berlin<0?0:desired-limits[berlin];
    // Keep the original owner's target budget and at least one point per city.
    // If degraded capacity cannot support exactly 3x, retain the base plan.
    if(berlin>=0 && policy.donorCountries.includes('德國') && grids[berlin].length>=desired &&
      extra>0 && donors.reduce((n,i)=>n+Math.max(0,limits[i]-1),0)>=extra) {
      limits[berlin]=desired;
      let remaining=extra,cursor=(Math.max(0,cycle)*extra)%donors.length;
      while(remaining>0) {
        const donor=donors[cursor++%donors.length];
        if(limits[donor]>1){limits[donor]--;remaining--;}
      }
    }
  }
  if(config.cityScores && config.rotationSamplesPerCity && !config.rotationCoverageTrial)
    redistribute(regions,grids,limits,config.cityScores);
  regions.forEach((region, regionIndex) => {
    const regionCenter = center(region);
    // 2026-08-20 之前這裡是 distance/10（上限 120 秒）疊加 cooldownS 下限，
    // 讓遠距離跨城市/跨洲永遠至少要等到 120 秒，不管 cooldownS 設多低。
    // 現場實測（同一晚，跨 9 個城市含洲際瞬移）native hook 對任意距離的瞬移
    // 都是同一種處理方式，沒有觀察到距離造成的額外延遲或失敗率，這個按距離
    // 疊加的安全邊際沒有實測依據，改成直接用 cooldownS，跨城市時間可以真的
    // 固定在使用者設定的秒數（例如 10 秒），不會被遠距離城市拉長。
    const travelCooldown = previous ? config.cooldownS : 0;
    let fullGrid = grids[regionIndex];
    const sampleLimit = limits[regionIndex];
    let selectedIndices = fullGrid.length <= sampleLimit
      ? fullGrid.map((_, index) => index)
      : Array.from({ length: sampleLimit }, (_, index) =>
        (Math.floor(index * fullGrid.length / sampleLimit) + cycle * sampleLimit) % fullGrid.length);
    if (cycle === 0 && config.rotationCoverageTrial === 'bangkok-outer-20261121' &&
        region.country === '泰國' && region.name === '曼谷 Bangkok' && config.radiusKm < 10) {
      const wider = centerRegion(region.name, region.country, regionCenter.lat, regionCenter.lng,
        Math.min(10, config.radiusKm + 1));
      const perimeter = grid(wider, config.gridStepM, phase).filter(point => {
        const lat = Number(point.lat.toFixed(7));
        const lng = Number(point.lng.toFixed(7));
        const outside = lat < region.latMin - 1e-7 || lat > region.latMax + 1e-7 ||
          lng < region.lngMin - 1e-7 || lng > region.lngMax + 1e-7;
        return outside && cityLandAllows(region.country, region.name, lat, lng);
      });
      const count = Math.min(4, Math.floor(sampleLimit / 4), perimeter.length);
      if (count > 0) {
        const evenlySpaced = (length: number) => Array.from({ length: count }, (_, index) =>
          Math.floor((index + 0.5) * length / count));
        const displaced = new Set(evenlySpaced(selectedIndices.length));
        selectedIndices = selectedIndices.filter((_, index) => !displaced.has(index))
          .concat(evenlySpaced(perimeter.length).map(index => fullGrid.length + index));
        fullGrid = [...fullGrid, ...perimeter];
        regions[regionIndex] = wider;
      }
    }
    selectedIndices.forEach((pointIndex, sampleIndex) => {
      const point = fullGrid[pointIndex];
      targets.push({
        country: region.country,
        city: region.name,
        lat: Number(point.lat.toFixed(7)),
        lng: Number(point.lng.toFixed(7)),
        regionIndex,
        pointIndex,
        cooldownS: sampleIndex === 0 ? Math.round(travelCooldown) : 0,
      });
    });
    previous = regionCenter;
  });
  // 2026-08-20：10,000→30,000。半徑從市中心（2km）擴大到含郊區（8km）後，
  // 單一城市點數可能暴增 40 倍，10,000 太容易被單一國家城市包擋住。拉到
  // 3 倍而不是一次衝到「全世界 65 包＋滿 8km」需要的近百萬點，是因為
  // materializeTargets 每 50 個 batch 才 await 一次 D1 round trip，點數
  // 一次衝太高有 Cloudflare Worker 執行時間逾時的風險，還沒有實測驗證過
  // 這個上限之上會不會逾時；真的要衝到百萬點等級需要先把 materialize 改成
  // 非同步/分批背景處理，不在這次最小成本改動範圍內。
  if (targets.length > 30_000) {
    throw new Error(`掃描範圍產生 ${targets.length} 點，超過 30,000 點上限`);
  }
  if (config.loop && targets.length && regions.length > 1) {
    targets[0].cooldownS = Math.max(targets[0].cooldownS, config.cooldownS);
  }
  return { regions, targets };
}
