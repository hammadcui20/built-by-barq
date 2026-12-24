// Every city the picker offers. `at` is the centre of the modelled square; `size` is its side in metres (1,600 when absent).
// To add one: add a line here, then run `node tools/build-city.mjs <id>`.
export const CITIES = [
  { id: 'new-york', name: 'New York', area: 'Lower Manhattan', country: 'United States', at: [40.7065, -74.00875], word: 'harbour', data: 'lower-manhattan', storm: 'sandy',
    tide: { station: '8518750', name: 'the Battery' }, nyc: true, home: { p: [-1010, 800, 1480], t: [-70, 40, 30] },
    marks: ['One World Trade Center', 'Woolworth', 'New York Stock Exchange', 'Federal Reserve', 'Trinity Church', 'Castle Clinton', 'Battery Maritime', '8 Spruce'],
    tries: [['flood sandy peak', 'Flood the city to the Sandy peak'], ['close broadway', 'Close Broadway'], ['burst the main under wall street', 'Burst a main under Wall Street'], ['cut power to seaport substation', 'Take the Seaport substation offline']] },
  { id: 'san-francisco', name: 'San Francisco', area: 'Embarcadero', country: 'United States', at: [37.7935, -122.3985], word: 'bay', tide: { station: '9414290', name: 'the Golden Gate' } },
  { id: 'toronto', name: 'Toronto', area: 'Harbourfront', country: 'Canada', at: [43.6445, -79.3805], word: 'lake' },
  { id: 'rio-de-janeiro', name: 'Rio de Janeiro', area: 'Centro', country: 'Brazil', at: [-22.9035, -43.1755], word: 'bay' },
  { id: 'london', name: 'London', area: 'The City and South Bank', country: 'United Kingdom', at: [51.5095, -0.0905], word: 'river' },
  { id: 'paris', name: 'Paris', area: 'Île de la Cité', country: 'France', at: [48.8548, 2.3475], word: 'river' },
  { id: 'amsterdam', name: 'Amsterdam', area: 'Centrum', country: 'Netherlands', at: [52.3708, 4.9000], word: 'canal' },
  { id: 'istanbul', name: 'Istanbul', area: 'Eminönü and Karaköy', country: 'Türkiye', at: [41.0195, 28.9745], word: 'sea' },
  { id: 'dubai', name: 'Dubai', area: 'Dubai Marina', country: 'United Arab Emirates', at: [25.0785, 55.1385], word: 'sea' },
  { id: 'cairo', name: 'Cairo', area: 'Downtown and Zamalek', country: 'Egypt', at: [30.0475, 31.2325], word: 'river' },
  { id: 'lagos', name: 'Lagos', area: 'Lagos Island', country: 'Nigeria', at: [6.4515, 3.3925], word: 'lagoon' },
  { id: 'cape-town', name: 'Cape Town', area: 'Waterfront and Foreshore', country: 'South Africa', at: [-33.9135, 18.4235], word: 'sea' },
  { id: 'mumbai', name: 'Mumbai', area: 'Fort and Colaba', country: 'India', at: [18.9275, 72.8325], word: 'harbour' },
  { id: 'singapore', name: 'Singapore', area: 'Marina Bay', country: 'Singapore', at: [1.2845, 103.8525], word: 'bay' },
  { id: 'hong-kong', name: 'Hong Kong', area: 'Central', country: 'China', at: [22.2835, 114.1575], word: 'harbour' },
  { id: 'tokyo', name: 'Tokyo', area: 'Nihonbashi', country: 'Japan', at: [35.6815, 139.7785], word: 'river' },
  { id: 'sydney', name: 'Sydney', area: 'Circular Quay', country: 'Australia', at: [-33.8605, 151.2095], word: 'harbour' },
];
