// Boomtown India board: Indian states as colour sets, their cities as properties.
// Mechanics (tile order, prices, rent tables, card effects) follow analysis/notes/rules.md.
// Names, card wording and visuals are our own.

export const CURRENCY = '₹';

export const GROUPS = {
  // iconBg: avatar background picked to contrast with the state icon.
  // flag: an original banner for each state (three stripes + emblem). Indian states have no official flags.
  bihar: { name: 'Bihar', code: 'BR', color: '#b08968', iconBg: '#fff4d6', flag: { stripes: ['#b08968', '#f6e7cb', '#2d6a4f'], symbol: '☸️' } },
  mp: { name: 'Madhya Pradesh', code: 'MP', color: '#2ec4b6', iconBg: '#14532d', flag: { stripes: ['#2ec4b6', '#fdf6e3', '#1b4332'], symbol: '🐅' } },
  rajasthan: { name: 'Rajasthan', code: 'RJ', color: '#ff9f1c', iconBg: '#1e3a8a', flag: { stripes: ['#ff9f1c', '#fff3c4', '#c1121f'], symbol: '🐪' } },
  up: { name: 'Uttar Pradesh', code: 'UP', color: '#43aa8b', iconBg: '#065f46', flag: { stripes: ['#43aa8b', '#ffffff', '#264653'], symbol: '🕌' } },
  gujarat: { name: 'Gujarat', code: 'GJ', color: '#4d7cfe', iconBg: '#1e1b4b', flag: { stripes: ['#4d7cfe', '#ffffff', '#e85d04'], symbol: '🦁' } },
  tamilnadu: { name: 'Tamil Nadu', code: 'TN', color: '#ef476f', iconBg: '#0f766e', flag: { stripes: ['#ef476f', '#fff1f3', '#7b2cbf'], symbol: '🛕' } },
  karnataka: { name: 'Karnataka', code: 'KA', color: '#a06cd5', iconBg: '#fde68a', flag: { stripes: ['#a06cd5', '#ffffff', '#3c096c'], symbol: '🐘' } },
  maharashtra: { name: 'Maharashtra', code: 'MH', color: '#ffd166', iconBg: '#b91c1c', flag: { stripes: ['#ffd166', '#ffffff', '#e76f51'], symbol: '⚔️' } },
};

// A landmark / signature icon per city, used as the tile's background art.
export const CITY_ICONS = {
  Gaya: '🛕', Patna: '🏛️', Gwalior: '🏯', Bhopal: '🌊', Indore: '🍲', Udaipur: '🛶', Jodhpur: '🏰', Jaipur: '🌸',
  Lucknow: '🍢', Agra: '🕌', Varanasi: '🪔', Surat: '💎', Vadodara: '🎭', Ahmedabad: '🪁', Madurai: '🛕', Coimbatore: '🧵',
  Chennai: '🏖️', Mysuru: '👑', Mangaluru: '⚓', Bengaluru: '💻', Pune: '🎓', Mumbai: '🎬',
};

const city = (name, group, price, rents, buildPrice) => ({
  type: 'city', name, group, price, rents, housePrice: buildPrice, hotelPrice: buildPrice,
});
const station = (name, short) => ({ type: 'station', name, short, price: 200, rents: [25, 50, 100, 200] });
const utility = (name, icon) => ({ type: 'utility', name, price: 150, icon });
const corner = (kind, name) => ({ type: 'corner', kind, name });
const card = (deck) => ({ type: 'card', deck, name: deck === 'fortune' ? 'Fortune' : 'Mystery' });

export const TILES = [
  corner('start', 'Launch'),
  city('Gaya', 'bihar', 60, [2, 10, 30, 90, 150, 240], 50),
  card('fortune'),
  city('Patna', 'bihar', 60, [4, 20, 60, 190, 330, 460], 50),
  { type: 'tax', name: 'Income Tax', percent: 10 },
  station('Delhi Airport', 'DEL'),
  city('Gwalior', 'mp', 100, [6, 30, 90, 260, 380, 540], 50),
  city('Bhopal', 'mp', 110, [6, 30, 90, 280, 400, 560], 50),
  card('mystery'),
  city('Indore', 'mp', 120, [8, 40, 110, 300, 460, 610], 50),
  corner('jail', 'Lockup'),
  city('Udaipur', 'rajasthan', 130, [10, 50, 140, 440, 600, 740], 100),
  utility('Power Grid', '⚡'),
  city('Jodhpur', 'rajasthan', 140, [10, 50, 160, 460, 630, 760], 100),
  city('Jaipur', 'rajasthan', 160, [12, 60, 180, 500, 700, 900], 100),
  station('Kolkata Airport', 'CCU'),
  city('Lucknow', 'up', 180, [14, 70, 190, 540, 760, 950], 100),
  card('fortune'),
  city('Agra', 'up', 190, [15, 70, 210, 560, 760, 960], 100),
  city('Varanasi', 'up', 200, [15, 80, 220, 600, 780, 1000], 100),
  corner('holiday', 'Holiday'),
  city('Surat', 'gujarat', 210, [18, 90, 240, 680, 850, 1000], 150),
  card('mystery'),
  city('Vadodara', 'gujarat', 220, [20, 90, 260, 710, 900, 1100], 150),
  city('Ahmedabad', 'gujarat', 240, [20, 100, 290, 740, 920, 1100], 150),
  station('Hyderabad Airport', 'HYD'),
  city('Madurai', 'tamilnadu', 260, [20, 100, 320, 800, 950, 1100], 150),
  utility('Water Board', '💧'),
  city('Coimbatore', 'tamilnadu', 270, [20, 120, 350, 825, 1000, 1150], 150),
  city('Chennai', 'tamilnadu', 280, [25, 120, 350, 850, 1000, 1200], 150),
  corner('gotojail', 'Busted!'),
  city('Mysuru', 'karnataka', 290, [25, 120, 380, 850, 1050, 1250], 200),
  city('Mangaluru', 'karnataka', 300, [26, 140, 400, 950, 1150, 1300], 200),
  card('fortune'),
  city('Bengaluru', 'karnataka', 320, [30, 140, 440, 1000, 1200, 1400], 200),
  station('Kochi Airport', 'COK'),
  card('mystery'),
  city('Pune', 'maharashtra', 360, [35, 180, 550, 1150, 1350, 1525], 200),
  { type: 'tax', name: 'GST', amount: 75 },
  city('Mumbai', 'maharashtra', 400, [50, 200, 600, 1400, 1700, 2000], 200),
];

const c = (text, effect) => ({ text, effect });

export const DECKS = {
  fortune: [
    c('Advance to Launch.', { type: 'moveTo', index: 0, collect: true }),
    c('An old fixed deposit matures. Collect ₹200.', { type: 'earn', amount: 200 }),
    c('Your scooter needs petrol. Pay ₹50.', { type: 'pay', amount: 50 }),
    c('Your mutual fund did well. Collect ₹50.', { type: 'earn', amount: 50 }),
    c('Busted! Go straight to Lockup.', { type: 'jail' }),
    c('You host the Diwali party. Collect ₹50 from every player.', { type: 'collectEach', amount: 50 }),
    c('Festival bonus! Collect ₹20.', { type: 'earn', amount: 20 }),
    c('Your income tax refund arrives. Collect ₹100.', { type: 'earn', amount: 100 }),
    c('It is your birthday. Collect ₹10 from every player.', { type: 'collectEach', amount: 10 }),
    c('Gift vouchers redeemed. Collect ₹100.', { type: 'earn', amount: 100 }),
    c('Vehicle insurance renewal. Pay ₹60.', { type: 'pay', amount: 60 }),
    c('Your phone screen cracked. Pay ₹50 for repairs.', { type: 'pay', amount: 50 }),
    c('Your side business made a profit. Collect ₹25.', { type: 'earn', amount: 25 }),
    c('Monsoon repairs: pay ₹30 per house and ₹120 per hotel.', { type: 'repairs', perHouse: 30, perHotel: 120 }),
    c('You won a small lottery prize. Collect ₹15.', { type: 'earn', amount: 15 }),
    c('A cousin repays an old loan. Collect ₹100.', { type: 'earn', amount: 100 }),
    c('Get out of Lockup free. Keep this card until needed.', { type: 'pardon' }),
  ],
  mystery: [
    c('Advance to Launch.', { type: 'moveTo', index: 0, collect: true }),
    c('Take the train to Ahmedabad.', { type: 'moveTo', index: 24, collect: true }),
    c('Plan a trip to Udaipur.', { type: 'moveTo', index: 11, collect: true }),
    c('Advance to the next utility.', { type: 'moveToNext', kind: 'utility' }),
    c('Fly to the next airport.', { type: 'moveToNext', kind: 'station' }),
    c('Dividend credited. Collect ₹60.', { type: 'earn', amount: 60 }),
    c('Missed your stop! Go back 3 spaces.', { type: 'moveSteps', steps: -3 }),
    c('Busted! Go straight to Lockup.', { type: 'jail' }),
    c('Renovation time: pay ₹25 per house and ₹100 per hotel.', { type: 'repairs', perHouse: 25, perHotel: 100 }),
    c('Traffic challan. Pay ₹20.', { type: 'pay', amount: 20 }),
    c('Catch a flight from Delhi Airport.', { type: 'moveTo', index: 5, collect: true }),
    c('Head to Mumbai for a big meeting.', { type: 'moveTo', index: 39, collect: true }),
    c('You lost a cricket bet. Pay every player ₹50.', { type: 'payEach', amount: 50 }),
    c('Your startup investment pays off. Collect ₹150.', { type: 'earn', amount: 150 }),
    c('You won a scholarship. Collect ₹100.', { type: 'earn', amount: 100 }),
    c('Help a friend with wedding costs. Pay ₹50.', { type: 'pay', amount: 50 }),
    c('Get out of Lockup free. Keep this card until needed.', { type: 'pardon' }),
  ],
};

export const PLAYER_COLORS = ['#ef476f', '#4d7cfe', '#06d6a0', '#ffd166', '#a06cd5', '#ff9f1c', '#2ec4b6', '#f78fb3'];
