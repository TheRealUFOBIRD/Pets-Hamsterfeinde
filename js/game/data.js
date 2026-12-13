// Static game data (pure, no imports). All in-game text is English.
//
// Icon names: every entry has an `icon` string. It is the entry id unless noted, so the UI can map
// specific pixel icons and fall back to a generic one by `kind` (food/treat/medicine/item/cage/floor).

// ---------------------------------------------------------------------------------------------
// Breeds — temperRoll = relative weights for traits.temper when a hamster is created.
export const BREEDS = {
  dwarf_grey: {
    name: 'Grey Dwarf',
    desc: 'A tiny grey fluffball with a dark stripe down its back. Quick, curious and always busy stuffing its cheeks.',
    price: 40, sizeRange: [0.85, 0.93], rarity: 'common',
    temperRoll: { calm: 2, shy: 3, grumpy: 2, playful: 3 },
  },
  cream: {
    name: 'Cream Syrian',
    desc: 'Soft as vanilla pudding and twice as sweet. A gentle beginner hamster that loves a quiet routine.',
    price: 50, sizeRange: [0.98, 1.1], rarity: 'common',
    temperRoll: { calm: 5, shy: 2, grumpy: 1, playful: 2 },
  },
  golden: {
    name: 'Golden Syrian',
    desc: 'The classic! Orange back, snow-white belly, chubby cheeks. Bold, friendly and a master of the wheel.',
    price: 60, sizeRange: [0.97, 1.12], rarity: 'common',
    temperRoll: { calm: 3, shy: 1, grumpy: 2, playful: 4 },
  },
  roborovski: {
    name: 'Roborovski',
    desc: 'The smallest and fastest hamster around. Sandy, speedy and impossible to catch twice in a row.',
    price: 75, sizeRange: [0.85, 0.9], rarity: 'uncommon',
    temperRoll: { calm: 1, shy: 4, grumpy: 1, playful: 4 },
  },
  black: {
    name: 'Black Bear',
    desc: 'Jet-black fur with a velvet shine. Looks like a tiny bear, has the attitude of one too.',
    price: 85, sizeRange: [1.0, 1.15], rarity: 'uncommon',
    temperRoll: { calm: 2, shy: 1, grumpy: 4, playful: 3 },
  },
  white: {
    name: 'Albino',
    desc: 'Pure white with ruby-red eyes. A little mysterious, a little dramatic, very fond of naps.',
    price: 95, sizeRange: [0.96, 1.1], rarity: 'uncommon',
    temperRoll: { calm: 4, shy: 3, grumpy: 2, playful: 1 },
  },
  panda: {
    name: 'Panda',
    desc: 'Grey and white patches like a little panda. Everyone at the park wants to hold one. Handle with love!',
    price: 120, sizeRange: [0.95, 1.1], rarity: 'rare',
    temperRoll: { calm: 3, shy: 2, grumpy: 1, playful: 4 },
  },
  teddy: {
    name: 'Teddy Longhair',
    desc: 'A golden longhair with a fluffy skirt of fur. Basically a walking pom-pom. Needs a lot of grooming time.',
    price: 150, sizeRange: [1.0, 1.15], rarity: 'rare',
    temperRoll: { calm: 4, shy: 1, grumpy: 2, playful: 3 },
  },
};

// ---------------------------------------------------------------------------------------------
// Bowl foods. `portions` = number of full bowl fills you get per purchase.
// `effect` = stat change per SERVING; one serving = 0.1 of a full bowl (a full bowl = 10 servings).
export const FOODS = {
  seeds: {   // id kept for old saves: this is the basic pellet food
    name: 'Basic Pellets', desc: 'Plain everyday hamster pellets. Cheap, filling, a little boring.',
    price: 8, portions: 5, icon: 'pellets',
    effect: { hunger: 18, thirst: 0, happiness: 0.4, hp: 0 },
  },
  pellets: {
    name: 'Lab Pellets', desc: 'Pressed nutrition pellets. Very healthy, zero excitement.',
    price: 12, portions: 6, icon: 'pellets',
    effect: { hunger: 22, thirst: -1, happiness: 0, hp: 0.4 },
  },
  veggie_mix: {
    name: 'Veggie Mix', desc: 'Dried peas, carrot flakes and herbs. Juicy enough to help with thirst.',
    price: 15, portions: 4, icon: 'veggie_mix',
    effect: { hunger: 15, thirst: 5, happiness: 1, hp: 0.6 },
  },
  fruit_mix: {
    name: 'Fruit Mix', desc: 'Apple chips and berries. Sweet! Hamsters squeak with joy.',
    price: 18, portions: 4, icon: 'fruit_mix',
    effect: { hunger: 13, thirst: 7, happiness: 2.2, hp: 0 },
  },
  premium: {
    name: 'Premium Feast', desc: 'Gourmet blend with nuts, herbs and dried mealworms. The good stuff.',
    price: 35, portions: 5, icon: 'premium',
    effect: { hunger: 24, thirst: 2, happiness: 2.5, hp: 1 },
  },
};

// Drinks: one portion refills the water bottle once.
export const DRINKS = {
  water: {
    name: 'Fresh Water', desc: 'A jug of clean water. One jug fills the bottle once.',
    price: 4, portions: 3, icon: 'water',
  },
};

// Cleaning tools. `portions` = cleanings you get per purchase (it wears out).
export const TOOLS = {
  brush: {
    name: 'Cleaning Brush', desc: 'Scrubs a dirty cage clean in a little mini game. Use it from your bag or the cage badge. Lasts 5 cleanings.',
    price: 10, portions: 5, icon: 'brush',
  },
};

// Hand-fed treats. `portions` = units per purchase. One unit per giveTreat. `money` = coins earned
// when a happy hamster gets it (rate-limited per hamster). `trust` gained per treat.
export const TREATS = {
  sunflower_seed: {
    name: 'Sunflower Seed', desc: 'One big stripy seed. Cheek-pouch approved.',
    price: 5, portions: 5, icon: 'sunflower_seed', money: 1, trust: 2,
    effect: { hunger: 5, thirst: 0, happiness: 6, hp: 0 },
  },
  carrot_stick: {
    name: 'Carrot Stick', desc: 'Crunchy and juicy. Good for teeth and thirst.',
    price: 6, portions: 4, icon: 'carrot_stick', money: 1, trust: 2,
    effect: { hunger: 7, thirst: 7, happiness: 6, hp: 1 },
  },
  yogurt_drop: {
    name: 'Yogurt Drop', desc: 'A sweet little drop of joy. Hamsters will do anything for one.',
    price: 10, portions: 3, icon: 'yogurt_drop', money: 2, trust: 4,
    effect: { hunger: 4, thirst: 0, happiness: 12, hp: 0 },
  },
  mealworm: {
    name: 'Mealworm', desc: 'Wriggly protein snack. Gross for you, a feast for them. Helps healing.',
    price: 15, portions: 3, icon: 'mealworm', money: 3, trust: 5,
    effect: { hunger: 12, thirst: 0, happiness: 14, hp: 4 },
  },
};

export const MEDICINE = {
  bandage: {
    name: 'Bandage', desc: 'Patches up bumps and scrapes. A little dignity loss included.',
    price: 15, icon: 'bandage', effect: { hp: 20, happiness: -2 },
  },
  vitamin_drops: {
    name: 'Vitamin Drops', desc: 'Tasty drops that perk up a sad or weak hamster.',
    price: 22, icon: 'vitamin_drops', effect: { hp: 10, happiness: 10 },
  },
  vet_kit: {
    name: 'Vet Kit', desc: 'The full emergency treatment. Works wonders on badly hurt hamsters.',
    price: 60, icon: 'vet_kit', effect: { hp: 60, happiness: 5 },
  },
};

// ---------------------------------------------------------------------------------------------
// Cage items — keys are the gfx item types. `fun` 0..3 = how much playing with it pleases a hamster.
export const ITEMS = {
  food_bowl:    { name: 'Food Bowl',     desc: 'A sturdy blue bowl. Fill it with food and watch the cheeks grow.', price: 10, icon: 'food_bowl', fun: 0, maxPerCage: 2 },
  water_bottle: { name: 'Water Bottle',  desc: 'Clips onto the bars. Drip, drip, slurp.', price: 12, icon: 'water_bottle', fun: 0, maxPerCage: 2 },
  house:        { name: 'Brick House',   desc: 'A cozy little brick house with an arched door. Perfect for naps.', price: 35, icon: 'house', fun: 0.5, maxPerCage: 3 },
  wheel:        { name: 'Running Wheel', desc: 'Spin to win! Happy runners earn you coins.', price: 60, icon: 'wheel', fun: 3, maxPerCage: 2 },
  tube:         { name: 'Play Tube',     desc: 'Green ribbed tube with yellow rims. Zoom in, zoom out.', price: 30, icon: 'tube', fun: 2, maxPerCage: 3 },
  chew_toy:     { name: 'Chew Toy',      desc: 'Wooden chew stick. Keeps teeth short and boredom away.', price: 8, icon: 'chew_toy', fun: 1, maxPerCage: 4 },
  ball:         { name: 'Play Ball',     desc: 'A light wicker ball to push around the cage.', price: 15, icon: 'ball', fun: 2, maxPerCage: 3 },
  igloo:        { name: 'Igloo',         desc: 'Translucent green dome. Snug hideout, sneaky peek-in view.', price: 30, icon: 'igloo', fun: 0.5, maxPerCage: 3 },
  hammock:      { name: 'Hammock',       desc: 'A soft hanging bed. For hamsters who nap in style.', price: 25, icon: 'hammock', fun: 1, maxPerCage: 2 },
  sand_bath:    { name: 'Sand Bath',     desc: 'Fine sand for rolling around. Spa day, every day.', price: 40, icon: 'sand_bath', fun: 2, maxPerCage: 1 },
  wood_block:   { name: 'Climb Block',   desc: 'Octagonal light-wood block to climb and gnaw.', price: 12, icon: 'wood_block', fun: 1, maxPerCage: 4 },
  arch_tunnel:  { name: 'Arch Tunnel',   desc: 'Purple translucent arch. Run through it again and again.', price: 20, icon: 'arch_tunnel', fun: 1.5, maxPerCage: 3 },
  seesaw:       { name: 'Seesaw',        desc: 'Wooden seesaw. Up, down, wobble, squeak!', price: 45, icon: 'seesaw', fun: 2.5, maxPerCage: 2 },
  stump_house:  { name: 'Tree Stump',    desc: 'A mossy tree-stump house with a little door hole. Smells like forest.', price: 70, icon: 'stump_house', fun: 1, maxPerCage: 2 },
  log_house:    { name: 'Log Cabin',     desc: 'A wooden log cabin with a corrugated roof. Rustic luxury.', price: 90, icon: 'log_house', fun: 1, maxPerCage: 2 },
  climb_tower:  { name: 'Climb Tower',   desc: 'A raised platform with a wooden ladder. The view from the top!', price: 80, icon: 'climb_tower', fun: 2.5, maxPerCage: 2 },
  castle:       { name: 'Stone Castle',  desc: 'A real castle with ivy on the walls. Fit for hamster royalty.', price: 120, icon: 'castle', fun: 1.5, maxPerCage: 1 },
};

// ---------------------------------------------------------------------------------------------
// Cage tiers (sizes from the architecture contract). maxHamsters: bigger cage = more room-mates.
export const CAGES = [
  { tier: 0, name: 'Starter Cage', desc: 'Small, but it is home. Room for two hamsters.', price: 0,
    size: { w: 8, d: 5, h: 5 }, maxItems: 6, maxHamsters: 2, icon: 'cage0' },
  { tier: 1, name: 'Comfy Cage', desc: 'A roomier cage with space for three hamsters and more toys.', price: 150,
    size: { w: 10, d: 6, h: 5.5 }, maxItems: 9, maxHamsters: 3, icon: 'cage1' },
  { tier: 2, name: 'Deluxe Cage', desc: 'Lots of floor space. Four hamsters can live here happily.', price: 400,
    size: { w: 12, d: 7, h: 6 }, maxItems: 12, maxHamsters: 4, icon: 'cage2' },
  { tier: 3, name: 'Hamster Palace', desc: 'A playground kingdom with room for four hamsters.', price: 900,
    size: { w: 15, d: 8, h: 6.5 }, maxItems: 16, maxHamsters: 4, icon: 'cage3' },
  { tier: 4, name: 'Grand Cage', desc: 'Extra wide and extra deep. Room for five hamsters.', price: 1400,
    size: { w: 16.4, d: 8.6, h: 6.5 }, maxItems: 20, maxHamsters: 5, icon: 'cage4' },
  { tier: 5, name: 'Hamster Mansion', desc: 'Fills the whole table. Six hamsters and all the toys they want.', price: 2200,
    size: { w: 17.2, d: 9.2, h: 6.5 }, maxItems: 24, maxHamsters: 6, icon: 'cage5' },
];

// Cage colour styles: tray / rim / top-frame colour and bar finish. Bought once, then free to switch.
export const CAGE_STYLES = {
  classic: { name: 'Classic Red', desc: 'The good old red cage.', price: 0, tray: '#d8282e', bars: 'metal' },
  ocean: { name: 'Ocean Blue', desc: 'Deep blue tray with white bars.', price: 120, tray: '#2f7ad0', bars: 'white' },
  mint: { name: 'Mint Fresh', desc: 'Cool mint green with white bars.', price: 120, tray: '#36b884', bars: 'white' },
  bubblegum: { name: 'Bubblegum', desc: 'Sweet pink with white bars.', price: 150, tray: '#ee6aa8', bars: 'white' },
  sunny: { name: 'Sunshine', desc: 'Bright yellow with sky-blue bars.', price: 150, tray: '#f2b824', bars: 'blue' },
  forest: { name: 'Forest Cabin', desc: 'Moss green with wooden bars.', price: 220, tray: '#5f8a34', bars: 'wood' },
  royal: { name: 'Royal Purple', desc: 'Purple tray with golden bars. Fancy!', price: 320, tray: '#7a44c0', bars: 'gold' },
  midnight: { name: 'Midnight Gold', desc: 'Dark night blue with golden bars.', price: 400, tray: '#2e2c48', bars: 'gold' },
};

// Floors. comfort ~0.5..2 (1 = normal) affects happiness drift; dirtMul scales dirt growth.
export const FLOORS = {
  bedding:        { name: 'Grey Shavings',   desc: 'Classic grey-white wood shavings. Does the job.', price: 10, comfort: 1, dirtMul: 1, icon: 'bedding' },
  bedding_orange: { name: 'Golden Shavings', desc: 'Warm orange-beige shavings that smell like pine.', price: 20, comfort: 1.15, dirtMul: 0.95, icon: 'bedding_orange' },
  grass:          { name: 'Meadow Hay',      desc: 'Yellow-green grassy bedding. Feels like a summer field.', price: 40, comfort: 1.4, dirtMul: 1.1, icon: 'grass' },
  wood:           { name: 'Wooden Planks',   desc: 'Easy to clean, but hard on little paws.', price: 60, comfort: 0.7, dirtMul: 0.6, icon: 'wood' },
  cotton:         { name: 'Cloud Cotton',    desc: 'Fluffy white cotton bedding. Like sleeping on a cloud.', price: 90, comfort: 1.8, dirtMul: 1, icon: 'cotton' },
};

// ---------------------------------------------------------------------------------------------
// Friends. angerMul scales how fast mood drops when you mess with their hamsters.
// `lines` are short dialog snippets for speech boxes (picked at random by sim.friendEvent).
// places you can drive to (from the Visit list)
export const PLACES = {
  petstore: {
    name: 'Hamster Store', desc: 'A little pet shop full of hamsters looking for a home.',
    icon: 'heart', travelSeconds: 9, goText: 'Off to the Hamster Store! Room for one more?',
  },
  market: {
    name: 'Market', desc: 'Food, treats, care stuff, toys, houses and bigger cages.',
    icon: 'shop', travelSeconds: 9, goText: 'Off to the Market. Bring the shopping list!',
  },
};

export const FRIENDS = {
  lena: {
    name: 'Lena', desc: 'Your sweet neighbour. Loves her one fluffy hamster more than anything.',
    room: 'friend_lena', temper: 'sweet', color: '#ff8fb8', angerMul: 1.0, travelSeconds: 14,
    hamsters: [{ name: 'Mochi', breed: 'cream', temper: 'calm' }],
    lines: {
      greet: ['Hiii! Mochi has been waiting for you!', 'Come in, come in! I just cleaned the cage!'],
      happy: ['Aww, look how much Mochi likes you!', 'You are so good with hamsters!'],
      annoyed: ['Um... please be gentle with her?', 'Hey! Careful, she is tiny!'],
      angry: ['Stop it! You are scaring her!', 'What is WRONG with you?!'],
      kickout: ['Get out. Just... get out. Mochi needs rest.'],
      banned: ['I never want to see you again. Never!'],
      bye: ['Bye bye! Come again soon!'],
    },
  },
  tobi: {
    name: 'Tobi', desc: 'Chill gamer friend. His two hamsters live next to his PC and watch him play all night.',
    room: 'friend_tobi', temper: 'chill', color: '#7fc4ff', angerMul: 0.6, travelSeconds: 17,
    hamsters: [{ name: 'Pixel', breed: 'black', temper: 'playful' }, { name: 'Byte', breed: 'dwarf_grey', temper: 'shy' }],
    lines: {
      greet: ['Yo! Grab a seat, I am just finishing this round.', 'Ayy, the hamster whisperer is here.'],
      happy: ['Nice, Pixel never lets me do that.', 'Dude, they like you more than me.'],
      annoyed: ['Bro. Chill.', 'Uh, maybe do not do that?'],
      angry: ['Okay that is NOT cool, man.', 'Seriously, stop messing with them!'],
      kickout: ['Alright, game over. You gotta go.'],
      banned: ['Blocked. Unfriended. Uninstalled.'],
      bye: ['Later! GG.'],
    },
  },
  greta: {
    name: 'Greta', desc: 'Strict old lady from the corner house. Three well-behaved hamsters and zero patience.',
    room: 'friend_greta', temper: 'strict', color: '#c9a2ff', angerMul: 1.9, travelSeconds: 20,
    hamsters: [
      { name: 'Baron', breed: 'golden', temper: 'grumpy' },
      { name: 'Erna', breed: 'white', temper: 'calm' },
      { name: 'Krümel', breed: 'roborovski', temper: 'shy' },
    ],
    lines: {
      greet: ['Wipe your feet. And do not touch anything.', 'You are late. The hamsters have been fed already.'],
      happy: ['Hmph. You are not entirely hopeless.', 'Baron seems to tolerate you. Remarkable.'],
      annoyed: ['Young one, hands where I can see them.', 'Careful! These hamsters are older than your manners.'],
      angry: ['HOW DARE YOU!', 'In my day we treated animals with respect!'],
      kickout: ['OUT! Out of my house this instant!'],
      banned: ['You will never set foot in this house again.'],
      bye: ['Good day. Close the door behind you.'],
    },
  },
};

// ---------------------------------------------------------------------------------------------
export const HAMSTER_NAMES = [
  'Peanut', 'Biscuit', 'Nugget', 'Muffin', 'Pudding', 'Cookie', 'Waffle', 'Pretzel', 'Noodle', 'Dumpling',
  'Pebble', 'Button', 'Bean', 'Sprout', 'Tofu', 'Pickles', 'Cinnamon', 'Hazel', 'Maple', 'Honey',
  'Caramel', 'Butterscotch', 'Toffee', 'Fudge', 'Cocoa', 'Oreo', 'Marshmallow', 'Popcorn', 'Cupcake', 'Truffle',
  'Whiskers', 'Squeaky', 'Fluffy', 'Snickers', 'Chipmunk', 'Bubbles', 'Pip', 'Pippin', 'Ziggy', 'Nibbles',
  'Gizmo', 'Rocket', 'Turbo', 'Zoom', 'Sonic', 'Bolt', 'Pumpkin', 'Acorn', 'Chestnut', 'Walnut',
  'Mango', 'Kiwi', 'Coconut', 'Apricot', 'Teddy', 'Bun', 'Dot', 'Tiny', 'Hamlet', 'Sir Squeaks',
  'Professor Cheeks', 'Gouda', 'Brie', 'Hamtaro', 'Fuzzy', 'Ginger',
];

// Default layout of the starter cage (tier0 8x5: inner floor roughly x in [-3.6,3.6], z in [-2.2,2.2]).
export const STARTER_ITEMS = [
  { type: 'house', x: 2.4, z: -0.9, rot: 0 },
  { type: 'food_bowl', x: -1.6, z: 0.7, rot: 0 },
  { type: 'water_bottle', x: -2.8, z: -2.2, rot: 0 },
];

// Tuning constants shared by sim + brain (game minutes; 1 real second = 1 game minute).
export const TUNING = {
  minutesPerRealSecond: 1,
  hungerPerHour: 3.5,          // 100 -> 30 ("hungry") in 20 game hours = 20 real minutes
  thirstPerHour: 3.8,          // 100 -> 30 in ~18 real minutes
  energyAwakePerHour: 4,
  energySleepPerHour: 16,
  dirtPerHamsterHour: 0.012,
  hungryAt: 30, thirstyAt: 30, sadAt: 25,
  starveBelow: 15,             // HP loss starts below this hunger/thirst value
  starveHpPerHourMax: 1.4,     // per stat, at 0
  regenHpPerHour: 3,           // when well cared for
  servingFill: 0.1,            // bowl fill per serving
  waterServing: 0.05,          // bottle level per drink serving
  thirstPerServing: 20,
  lostReturnMinutes: 24 * 60,

  // --- happiness / mood (see sim.happinessFactors). Happiness drifts toward a target; penalties lower it.
  happyBase: 50,               // resting target in a plain clean cage
  happyWellFedBonus: 10,       // hunger & thirst both > 60
  happyRiseRate: 3,            // points per game hour toward a higher target
  happyFallRate: 3,            // points per game hour toward a lower target (base) ...
  happyFallGapMul: 0.12,       // ... + this * gap caused by bad conditions (not by extra joy), so big problems drag it down faster
  dirtHappyFrom: 0.15,         // dirt below this does not bother them
  dirtHappyMax: 45,            // target penalty at dirt 1.0 (curve: ((dirt - from) / (1 - from))^1.2)
  hungryWithFood: 12,          // max target penalty for hunger (at 0) while food IS in the bowl
  hungryNoFood: 45,            // max target penalty for hunger while the bowl is empty
  thirstyWithWater: 12,        // same for thirst / bottle
  thirstyNoWater: 45,
  needNoFoodFrom: 70,          // with nothing to eat/drink, worry starts below this hunger/thirst
  needWithFoodFrom: 35,        // with food there, only real hunger below this matters
  hurtHappyPenalty: 15,        // hp < 40

  // --- stress: short-term "grudge" memory (0..100) from throws, bad petting, zaps, bites, fights, annoyance
  stressHappyMul: 0.45,        // target penalty per stress point (stress 60 -> -27)
  stressDiminish: 0.6,         // each new bump is scaled by (1 - this * stress/100): hard to max out
  stressThrowBase: 15,         // per throw (+ stressThrowPerSpeed * impact speed, speed capped at 40)
  stressThrowPerSpeed: 0.4,
  stressPerDamage: 0.8,        // player-caused damage (bites from treats, squeezes, falls, fights...)
  stressBadPet: 1.2,           // per bad stroke (+ stressBadPetMul * badness); strokes come in quickly
  stressBadPetMul: 1.8,
  stressWoke: 4,               // woken by petting
  stressZap: 4,                // got so annoyed it zapped / bit
  stressAnnoyPerHour: 1.5,     // per annoy point above stressAnnoyFrom, per game hour
  stressFearPerHour: 1.0,      // per fear point above stressFearFrom, per game hour
  stressAnnoyFrom: 20, stressFearFrom: 20,
  stressDecayPerHour: 3,       // when calm (+ stressDecayPropPerHour * stress)
  stressDecayPropPerHour: 0.08,
  stressTreatRelief: 10,       // treat eaten
  stressGoodPetRelief: 0.8,    // per good stroke * quality
};
