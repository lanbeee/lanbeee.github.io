// Auto emoji suggestion based on the item name. Three deterministic lexical
// tiers run instantly on every keystroke: (1) a habit alias table with fuzzy
// typo recovery, (2) the full Unicode 17.0 catalog (`lib/emoji/catalog.json`,
// ~1,600 base concepts) matched through English morphology — plurals, -ing/
// -ed, compounds like "houseplant" — so any English noun, verb or phrase that
// names a concept resolves without per-domain rules, and (3) a stable generic
// that is held (not rehashed) while a name merely grows. Only when nothing
// lexical matches does Needle 3 (if already downloaded) rank catalog-derived
// candidates semantically, under a calibrated score + margin gate, so noise
// can never swap a confident match for scissors. Fuzzy matching rejects a
// first-letter swap with an identical remainder so "wakeup" cannot become 💄.

const EMOJI_MAP = [
  { words: ['run', 'running', 'jog', 'jogging', 'sprint'], emoji: '🏃' },
  { words: ['walk', 'walking', 'hike', 'hiking', 'stroll', 'amble'], emoji: '🚶' },
  { words: ['gym', 'workout', 'exercise', 'fitness', 'lift weights', 'weights', 'strength', 'crossfit'], emoji: '🏋️' },
  { words: ['yoga', 'stretch', 'stretching', 'flexibility', 'pilates'], emoji: '🤸' },
  { words: ['swim', 'swimming', 'swimming pool', 'swim laps'], emoji: '🏊' },
  { words: ['bike', 'biking', 'cycle', 'cycling', 'cyclist', 'bike ride', 'spin class'], emoji: '🚴' },
  { words: ['dance', 'dancing', 'dancer', 'zumba'], emoji: '💃' },
  { words: ['meditate', 'meditation', 'meditating', 'mindful', 'mindfulness'], emoji: '🧘' },
  { words: ['sleep', 'asleep', 'bed', 'rest', 'nap', 'napping', 'siesta'], emoji: '🛌' },
  { words: ['wake', 'waking', 'wakeup', 'wake-up', 'wake up', 'waking up', 'morning', 'early', 'dawn', 'sunrise'], emoji: '🌅' },
  { words: ['doctor', 'checkup', 'check-up', 'dentist', 'appointment', 'clinic'], emoji: '🏥' },
  { words: ['pill', 'pills', 'medicine', 'medication', 'vitamin', 'vitamins', 'supplement', 'supplements', 'prescription', 'prescriptions', 'pharmacy', 'refill prescription', 'antibiotic', 'antibiotics', 'inhaler', 'ibuprofen', 'aspirin', 'probiotic', 'creatine', 'electrolytes', 'magnesium', 'melatonin', 'multivitamin'], emoji: '💊' },
  { words: ['water', 'hydrate', 'hydration', 'drink water'], emoji: '💧' },
  { words: ['weigh', 'weigh-in', 'weigh myself', 'body weight'], emoji: '⚖️' },
  { words: ['cook', 'cooking', 'meal prep', 'bake', 'baking', 'baker', 'homemade', 'kitchen', 'microwave', 'microwave oven', 'oven', 'stove', 'stovetop', 'cooktop', 'air fryer', 'airfryer', 'toaster oven', 'blender', 'food processor', 'mixer', 'slow cooker', 'crockpot', 'instant pot', 'rice cooker', 'pressure cooker', 'skillet', 'wok', 'cookware', 'bakeware', 'preheat', 'reheat', 'defrost', 'marinate', 'simmer', 'leftovers', 'pantry', 'cutting board', 'utensils', 'silverware', 'cutlery', 'tupperware'], emoji: '🍳' },
  { words: ['breakfast', 'lunch', 'dinner', 'meal', 'meals', 'eat', 'eating', 'dine', 'dining'], emoji: '🍽️' },
  { words: ['coffee', 'caffeine', 'espresso', 'latte', 'coffee maker', 'french press'], emoji: '☕' },
  { words: ['tea', 'chai', 'matcha', 'herbal tea'], emoji: '🍵' },
  { words: ['kettle', 'tea kettle', 'electric kettle', 'boil water'], emoji: '🫖' },
  { words: ['soda', 'smoothie', 'green smoothie', 'protein shake', 'juice', 'milkshake'], emoji: '🥤' },
  { words: ['snack', 'snacking', 'cookie', 'cookies'], emoji: '🍪' },
  { words: ['salad', 'vegetable', 'vegetables', 'veggie', 'veggies', 'healthy eat'], emoji: '🥗' },
  { words: ['takeout', 'takeaway', 'food delivery', 'fast food', 'fastfood'], emoji: '🥡' },
  { words: ['sugar', 'dessert', 'pastry', 'cake'], emoji: '🍰' },
  { words: ['fasting', 'intermittent', 'intermittent fasting'], emoji: '⏰' },
  { words: ['read', 'reading', 'reader', 'book', 'books', 'novel'], emoji: '📖' },
  { words: ['study', 'studying', 'learn', 'learning', 'learner', 'course', 'courses', 'lesson', 'lessons', 'skill building', 'upskill', 'textbook', 'textbooks', 'workbook', 'chapter', 'chapters', 'memorize', 'memorizing', 'recite', 'reciting'], emoji: '📚' },
  { words: ['write', 'writing', 'writer', 'journal', 'journaling', 'diary', 'morning pages', 'brain dump'], emoji: '✍️' },
  { words: ['blog', 'blogging', 'blogger', 'blog post'], emoji: '📝' },
  { words: ['school', 'college', 'university', 'homework', 'assignment', 'assignments', 'exam', 'exams', 'midterm', 'midterms', 'finals', 'final exam', 'tuition', 'graduation', 'commencement', 'study group'], emoji: '🎓' },
  { words: ['language', 'vocabulary', 'learn spanish', 'learn french', 'learn german', 'learn chinese', 'learn japanese', 'learn italian', 'practice spanish', 'practice french'], emoji: '🗣️' },
  { words: ['news', 'headlines', 'current events', 'article'], emoji: '📰' },
  { words: ['social media', 'instagram', 'twitter', 'tiktok', 'facebook', 'linkedin', 'doomscroll', 'doom scrolling', 'youtube shorts', 'instagram reels'], emoji: '📱' },
  { words: ['phone', 'screen time', 'no screens', 'mobile', 'iphone', 'android'], emoji: '📱' },
  { words: ['tv', 'television', 'netflix', 'hulu', 'disney', 'binge', 'live stream'], emoji: '📺' },
  { words: ['movie', 'movies', 'film', 'films', 'cinema', 'theater', 'theatre'], emoji: '🎬' },
  { words: ['gaming', 'gamer', 'video game', 'video games', 'nintendo', 'playstation', 'xbox'], emoji: '🎮' },
  { words: ['youtube', 'video', 'videos'], emoji: '▶️' },
  { words: ['podcast', 'podcasts', 'audio', 'listen', 'listening'], emoji: '🎧' },
  { words: ['music', 'song', 'songs', 'sing', 'singing', 'playlist', 'spotify', 'apple music'], emoji: '🎵' },
  { words: ['work', 'office', 'job', 'working', 'commute', 'commuting'], emoji: '💼' },
  { words: ['email', 'emails', 'inbox', 'gmail'], emoji: '📧' },
  { words: ['plan', 'planning', 'planner', 'schedule', 'scheduling', 'organize', 'organizing', 'review', 'weekly'], emoji: '📋' },
  { words: ['code', 'coding', 'coder', 'programming', 'programmer', 'developer', 'software'], emoji: '💻' },
  { words: ['meeting', 'standup', 'conference'], emoji: '🤝' },
  { words: ['money', 'finance', 'financial', 'budget', 'budgeting', 'spend', 'spending', 'expense', 'expenses'], emoji: '💵' },
  { words: ['bill', 'bills', 'pay', 'payment', 'invoice', 'invoicing', 'send invoice', 'subscription'], emoji: '🧾' },
  { words: ['project', 'task', 'tasks', 'todo', 'to-do', 'checklist'], emoji: '✅' },
  { words: ['clean', 'cleaning', 'cleaner', 'tidy', 'tidying', 'declutter', 'decluttering', 'sanitize', 'disinfect', 'scrub', 'scrubbing', 'wipe', 'wiping', 'countertop', 'countertops', 'kitchen counter', 'bathroom', 'baseboards'], emoji: '🧹' },
  { words: ['laundry', 'clothes', 'washer', 'washing machine', 'dryer', 'tumble dryer', 'hamper', 'detergent', 'fabric softener', 'ironing', 'ironing board', 'steamer', 'linens', 'fold laundry', 'fold clothes', 'wash clothes', 'iron clothes', 'iron shirt'], emoji: '👕' },
  { words: ['dishes', 'dish', 'dishwasher', 'kitchen sink', 'sink', 'dish soap'], emoji: '🍽️' },
  { words: ['garden', 'gardening', 'gardener', 'yard', 'backyard', 'lawn', 'grass', 'lawnmower', 'mow', 'mow lawn', 'rake', 'raking', 'mulch', 'compost', 'fertilize', 'fertilizer', 'repot', 'repotting', 'plant', 'plants', 'watering', 'prune', 'weed'], emoji: '🌱' },
  { words: ['fix', 'repair', 'maintenance', 'diy', 'handyman', 'plumber', 'plumbing', 'electrician', 'faucet', 'drain', 'gutter', 'gutters', 'caulk', 'drywall', 'screwdriver', 'toolbox'], emoji: '🔧' },
  { words: ['skincare', 'skin care', 'moisturize', 'moisturizer', 'cleanser', 'toner', 'retinol', 'lotion', 'shampoo', 'conditioner', 'body wash', 'serum', 'sunscreen', 'spf', 'lip balm', 'chapstick'], emoji: '🧴' },
  { words: ['shower', 'showering'], emoji: '🚿' },
  { words: ['bath', 'take a bath', 'bathtub', 'bubble bath', 'bath time', 'bath kids', 'bathe kids'], emoji: '🛁' },
  { words: ['brush teeth', 'floss', 'flossing', 'teeth', 'tooth', 'dental', 'mouthwash'], emoji: '🪥' },
  { words: ['nails', 'manicure', 'pedicure', 'nail care'], emoji: '💅' },
  { words: ['hair', 'haircut', 'barber', 'salon', 'styling', 'hair care'], emoji: '💇' },
  { words: ['gratitude', 'thankful', 'grateful', 'appreciate', 'appreciation', 'thank'], emoji: '🙏' },
  { words: ['family', 'parent', 'parents', 'mom', 'dad', 'mother', 'father', 'sibling', 'siblings', 'brother', 'sister'], emoji: '👨‍👩‍👧‍👦' },
  { words: ['friend', 'friends', 'buddy', 'hang out', 'hanging out', 'socialize', 'socializing', 'catch up'], emoji: '👥' },
  { words: ['date night', 'dating', 'partner', 'spouse', 'relationship', 'romance'], emoji: '💙' },
  { words: ['call', 'phone call', 'video call', 'facetime', 'skype', 'chat'], emoji: '☎️' },
  { words: ['guitar', 'ukulele', 'music practice', 'band practice'], emoji: '🎸' },
  { words: ['piano', 'piano practice', 'piano lesson'], emoji: '🎹' },
  { words: ['art', 'draw', 'drawing', 'sketch', 'sketching', 'paint', 'painting', 'painter', 'watercolor'], emoji: '🎨' },
  { words: ['photo', 'photography', 'photographer', 'camera', 'picture', 'pictures', 'edit photos'], emoji: '📸' },
  { words: ['craft', 'crafting', 'scrapbook'], emoji: '✂️' },
  { words: ['breathe', 'breathing', 'breath', 'deep breath'], emoji: '🌬️' },
  { words: ['affirmation', 'affirmations', 'positivity', 'self-love', 'self care'], emoji: '💪' },
  { words: ['therapy', 'therapist', 'counsel', 'counseling', 'mental health'], emoji: '🧠' },
  { words: ['pet', 'pets', 'walk dog', 'walk the dog', 'feed pet', 'feed pets', 'feed dog', 'feed cat', 'vet'], emoji: '🐾' },
  { words: ['outdoor', 'outside', 'nature', 'trail', 'forest'], emoji: '🌳' },
  { words: ['travel', 'trip', 'trips', 'vacation', 'holiday', 'weekend away', 'adventure'], emoji: '🧳' },
  { words: ['savings', 'save money', 'saving money', 'piggy bank', 'invest', 'investing', 'emergency fund', 'sinking fund', 'rainy day fund'], emoji: '💰' },
  { words: ['donate', 'donation', 'charity', 'volunteer', 'volunteering'], emoji: '❤️' },
  { words: ['quit', 'stop', 'stopping', 'avoid', 'avoiding', 'cut out'], emoji: '🚫' },
  { words: ['limit', 'reduce', 'reducing', 'minimize', 'minimise', 'cut back', 'cutback'], emoji: '⛔' },
  { words: ['smoke', 'smoking', 'smoker', 'cigarette', 'cigarettes', 'vape', 'vaping', 'tobacco', 'nicotine'], emoji: '🚭' },
  { words: ['walk my dog'], emoji: '🐕' },
  { words: ['habit', 'habits', 'routine', 'daily', 'daily routine', 'morning routine', 'evening routine'], emoji: '🎯' },
  { words: ['practice', 'practicing', 'rehearse', 'rehearsal', 'training'], emoji: '🔄' },
  { words: ['goal', 'goals', 'target', 'milestone', 'objective'], emoji: '🎯' },
  { words: ['time', 'timer', 'pomodoro', 'focus', 'deep work', 'productivity'], emoji: '⏳' },
  // home & family
  { words: ['groceries', 'grocery', 'grocery shopping', 'groceries list', 'shopping list'], emoji: '🛒' },
  { words: ['baby', 'babies', 'infant', 'newborn', 'toddler', 'stroller', 'car seat', 'highchair', 'high chair', 'crib', 'bassinet', 'pacifier', 'teething', 'naptime', 'babysitter', 'nanny', 'daycare', 'preschool', 'kindergarten'], emoji: '👶' },
  { words: ['baby bottle', 'breastfeed', 'breastfeeding', 'breast pump', 'baby feed', 'formula', 'baby food'], emoji: '🍼' },
  { words: ['diaper', 'diapers', 'diaper bag', 'baby wipes', 'potty', 'potty training', 'nappy'], emoji: '👶' },
  { words: ['playdate', 'playground', 'park with kids', 'playroom'], emoji: '🧸' },
  { words: ['toys', 'pick up toys', 'tidy toys', 'organize toys'], emoji: '🧸' },
  { words: ['school run', 'school drop off', 'pick up kids', 'school pick up', 'carpool'], emoji: '🚗' },
  { words: ['bedtime', 'bedtime routine', 'put kids to bed', 'story time', 'storytime', 'lullaby'], emoji: '🌙' },
  { words: ['home management', 'home manager', 'household', 'household tasks', 'hallway', 'staircase', 'stairs', 'patio', 'balcony', 'porch', 'garage', 'attic', 'basement', 'entryway', 'mudroom', 'nursery', 'carpet', 'rug', 'rugs'], emoji: '🏠' },
  { words: ['sofa', 'couch', 'living room', 'ottoman', 'loveseat', 'sectional', 'recliner', 'armchair', 'coffee table'], emoji: '🛋️' },
  { words: ['desk', 'study desk', 'dining table', 'kitchen table', 'bookshelf', 'bookcase', 'dresser', 'nightstand', 'cupboard', 'cabinet', 'cabinets', 'shelf', 'shelves', 'furniture'], emoji: '🪑' },
  { words: ['curtain', 'curtains', 'blinds', 'windowsill', 'clean windows'], emoji: '🪟' },
  { words: ['fridge', 'refrigerator', 'freezer', 'ice maker', 'defrost freezer'], emoji: '🧊' },
  { words: ['errand', 'errands', 'run errands', 'chores', 'house chores', 'chore chart'], emoji: '📋' },
  { words: ['vacuum', 'vacuuming', 'mop', 'mopping', 'sweep', 'sweeping', 'dust', 'dusting', 'deep clean'], emoji: '🧹' },
  { words: ['meal plan', 'meal planning', 'menu plan', 'weekly menu'], emoji: '📝' },
  { words: ['lunch prep', 'lunchbox', 'snack prep', 'pack lunch'], emoji: '🍱' },
  { words: ['pediatrician', 'well check', 'wellness check', 'child doctor'], emoji: '🩺' },
  { words: ['birthday', 'birthday party', 'party planning', 'celebration'], emoji: '🎂' },
  { words: ['homework help', 'help with homework', 'tutor kids', 'help kids study'], emoji: '📚' },
  { words: ['sick kid', 'sick child', 'kid home sick', 'child sick'], emoji: '🤒' },
  { words: ['mom time', 'me time', 'self care mom', 'take a break'], emoji: '🧘' },
  // students
  { words: ['attend class', 'go to class', 'lecture', 'lectures', 'lecture hall', 'seminar', 'office hours', 'professor', 'campus', 'dorm', 'roommate'], emoji: '🏫' },
  { words: ['notes', 'note taking', 'lecture notes', 'class notes', 'study notes', 'binder', 'annotate', 'annotating', 'summarize', 'summarizing'], emoji: '📓' },
  { words: ['science', 'biology', 'chemistry', 'physics', 'lab', 'laboratory', 'experiment', 'lab report'], emoji: '🔬' },
  { words: ['math', 'mathematics', 'algebra', 'calculus', 'geometry', 'trigonometry', 'statistics', 'arithmetic', 'equations', 'calculator'], emoji: '📐' },
  { words: ['history', 'geography', 'civics', 'social studies'], emoji: '🌍' },
  { words: ['english', 'literature', 'poetry', 'essay', 'essays', 'research paper', 'term paper', 'rough draft', 'proofread', 'proofreading', 'bibliography', 'citations', 'worksheet', 'worksheets', 'problem set', 'pset', 'rubric'], emoji: '📝' },
  { words: ['presentation', 'speech', 'public speaking'], emoji: '🎤' },
  { words: ['flashcard', 'flashcards', 'index cards', 'anki', 'quizlet', 'spaced repetition', 'quiz', 'quiz yourself', 'self test', 'practice test', 'past papers', 'mock exam'], emoji: '🗂️' },
  { words: ['school bag', 'school supplies', 'permission slip', 'field trip', 'afterschool'], emoji: '🎒' },
  { words: ['revision', 'revise', 'review session', 'cram', 'cramming', 'study session'], emoji: '📖' },
  { words: ['deadline', 'due date', 'submission', 'submit', 'turn in', 'due tomorrow'], emoji: '⏰' },
  { words: ['research', 'researching', 'thesis', 'dissertation', 'capstone'], emoji: '🔍' },
  { words: ['library', 'study at library', 'library session'], emoji: '📚' },
  { words: ['semester', 'academic year'], emoji: '📅' },
  { words: ['syllabus', 'curriculum', 'course outline'], emoji: '📋' },
  { words: ['gpa', 'report card', 'transcript'], emoji: '📊' },
  { words: ['tutor', 'tutoring', 'tutoring session', 'group study'], emoji: '👨‍🏫' },
  { words: ['extracurricular', 'student club', 'after school'], emoji: '🎭' },
  { words: ['scholarship', 'scholarship application', 'financial aid'], emoji: '🎓' },
  { words: ['internship', 'intern', 'co-op', 'work term'], emoji: '💼' },
  // professionals
  { words: ['networking', 'professional network'], emoji: '🤝' },
  { words: ['resume', 'cv', 'cover letter', 'job application'], emoji: '📄' },
  { words: ['interview', 'job interview', 'phone screen'], emoji: '🤝' },
  { words: ['client', 'clients', 'customer', 'customers'], emoji: '🤝' },
  { words: ['slides', 'slide deck', 'powerpoint', 'keynote'], emoji: '📽️' },
  { words: ['report', 'reports', 'status report', 'weekly report', 'monthly report'], emoji: '📊' },
  { words: ['performance review', 'annual review', 'quarterly review', 'feedback'], emoji: '📋' },
  { words: ['summit', 'convention', 'networking event'], emoji: '🎤' },
  { words: ['workshop', 'workshops', 'training session', 'professional development'], emoji: '🛠️' },
  { words: ['certification', 'cert', 'certificate', 'certification exam'], emoji: '📜' },
  { words: ['promotion', 'promoted', 'career growth', 'advancement'], emoji: '📈' },
  { words: ['onboarding', 'new hire', 'orientation', 'ramp up'], emoji: '👋' },
  { words: ['brainstorm', 'brainstorming', 'ideation', 'creative session'], emoji: '💡' },
  { words: ['collaborate', 'collaboration', 'teamwork', 'cross-team'], emoji: '🤝' },
  { words: ['freelance', 'freelancer', 'freelancing', 'contractor', 'gig'], emoji: '👨‍💻' },
  { words: ['contract', 'contracts', 'proposal', 'proposals', 'scope'], emoji: '📝' },
  { words: ['portfolio', 'portfolio site', 'case study', 'work sample'], emoji: '📁' },
  { words: ['side project', 'side hustle', 'passion project', 'solo project'], emoji: '🚀' },
  { words: ['sprint planning', 'retro', 'retrospective', 'sprint review', 'daily standup', 'scrum'], emoji: '🔄' },
  { words: ['kpi', 'okr', 'metrics', 'metric', 'dashboard', 'analytics'], emoji: '📊' },
  { words: ['wfh', 'work from home', 'home office', 'remote work'], emoji: '🏠' },
  { words: ['leadership', 'team lead', 'manager', 'management', 'director'], emoji: '👑' },
  { words: ['mentor', 'mentoring', 'mentorship', 'coach', 'coaching'], emoji: '👨‍🏫' },
  { words: ['newsletter', 'newsletters', 'mailing list'], emoji: '📰' },
  { words: ['business trip', 'work trip', 'corporate travel', 'offsite'], emoji: '✈️' },
  { words: ['payroll', 'salary', 'compensation', 'bonus'], emoji: '💵' },
  { words: ['pto', 'vacation days', 'time off', 'paid time off'], emoji: '🌴' },
  { words: ['sick day', 'mental health day', 'call out'], emoji: '🤒' },
  { words: ['expense report', 'reimbursement'], emoji: '💰' },
  { words: ['compliance', 'regulation', 'security training'], emoji: '✅' },
  // general wellness & misc
  { words: ['back pain', 'neck pain', 'stretch break'], emoji: '🦴' },
  { words: ['eye strain', 'eye rest', 'screen break', 'look away', '20-20-20'], emoji: '👁️' },
  { words: ['step count', 'step goal', '10k steps', 'daily steps'], emoji: '👟' },
  { words: ['period', 'menstrual', 'cramps'], emoji: '🩸' },
  { words: ['headache', 'migraine', 'head pain'], emoji: '🤕' },
  { words: ['sugar free', 'no sugar', 'cut sugar', 'low sugar', 'healthy snack'], emoji: '🥗' },
  { words: ['junk food', 'no junk', 'cut junk', 'healthy choice'], emoji: '🥗' },
  { words: ['vegan', 'vegetarian', 'plant based', 'dairy free', 'gluten free'], emoji: '🥬' },
  { words: ['evening', 'night', 'nighttime', 'night routine'], emoji: '🌙' },
  { words: ['afternoon', 'midday', 'noon'], emoji: '☀️' },
  // faith & deen (the app already ships prayer-time anchors)
  { words: ['pray','prayer','salah','salat','namaz','islam','muslim','deen','faith','religion','ibadah','worship','mosque'], emoji: '🕌' },
  { words: ['quran',"qur'an",'koran','tilawah','tajweed','memorize quran','read quran'], emoji: '📖' },
  { words: ['dua','duaa','dhikr','dikr','adhkar','tasbih','istighfar','remembrance of god'], emoji: '🤲' },
  { words: ['ramadan','ramadhan','sawm','iftar','suhoor','sehri'], emoji: '🌙' },
  { words: ['sadaqah','zakat','philanthropy','fundraise'], emoji: '🤝' },
  // extra wellness & life
  { words: ['cold shower','cold plunge','ice bath','cryotherapy','cryo'], emoji: '🧊' },
  { words: ['sunlight','sun exposure','vitamin d','daylight','morning light'], emoji: '☀️' },
  { words: ['breathwork','wim hof','box breathing','pranayama','breathing exercise'], emoji: '🌬️' },
  { words: ['standing desk','stand more','upright'], emoji: '🧍' },
  { words: ['posture','sit up straight','ergonomic','ergonomics'], emoji: '🪑' },
  { words: ['inbox zero','triage','clear inbox','process email','empty inbox'], emoji: '📥' },
  { words: ['deliberate practice','self improvement'], emoji: '🧠' },
  // sports & fitness
  { words: ['tennis','racket','racquet','serve practice'], emoji: '🎾' },
  { words: ['basketball','hoops','basketball practice'], emoji: '🏀' },
  { words: ['football','soccer','futsal','football practice'], emoji: '⚽' },
  { words: ['american football','nfl','super bowl'], emoji: '🏈' },
  { words: ['golf','golfing','putting','putt','driving range'], emoji: '⛳' },
  { words: ['boxing','sparring','kickbox','kickboxing'], emoji: '🥊' },
  { words: ['martial arts','karate','taekwondo','judo','jiu jitsu','bjj','kung fu','muay thai','aikido'], emoji: '🥋' },
  { words: ['cricket','cricket match'], emoji: '🏏' },
  { words: ['table tennis','ping pong','pingpong'], emoji: '🏓' },
  { words: ['volleyball','beach volleyball'], emoji: '🏐' },
  { words: ['baseball'], emoji: '⚾' },
  { words: ['hockey','ice hockey','hockey practice'], emoji: '🏒' },
  { words: ['badminton','shuttlecock'], emoji: '🏸' },
  { words: ['climb','climbing','bouldering','rock climbing','indoor climbing'], emoji: '🧗' },
  { words: ['rowing','row machine','erg','kayak','kayaking'], emoji: '🚣' },
  { words: ['skiing','ski trip','ski lesson','snowboard','snowboarding'], emoji: '⛷️' },
  { words: ['surf','surfing','surf lesson','wakeboard'], emoji: '🏄' },
  { words: ['skate','skating','skateboard','skateboarding','longboard'], emoji: '🛹' },
  { words: ['ice skate','ice skating'], emoji: '⛸️' },
  { words: ['jump rope','skipping rope'], emoji: '🤸' },
  { words: ['fishing','angling','fish practice'], emoji: '🎣' },
  { words: ['bowling','tenpin','ten pin bowling','bowling night'], emoji: '🎳' },
  { words: ['cardio','aerobics','hiit','burpee','burpees','pushup','pushups','push up','push ups','pullup','pullups','pull up','pull ups','chin up','chin ups','situp','situps','sit up','plank','planks','squat','squats','lunge','lunges','deadlift','bench press','dumbbell','dumbbells','kettlebell','resistance band','treadmill','elliptical'], emoji: '🏋️' },
  { words: ['physio','physiotherapy','physical therapy','rehab','rehabilitation','sports therapy'], emoji: '🩺' },
  // body & grooming
  { words: ['shave','shaving','shaver'], emoji: '🪒' },
  { words: ['makeup','make up','cosmetics','lipstick','foundation'], emoji: '💄' },
  { words: ['perfume','cologne','deodorant','fragrance','body spray'], emoji: '🧴' },
  // food & drink
  { words: ['egg','eggs','omelette','omelet','scrambled eggs','boiled egg'], emoji: '🥚' },
  { words: ['bread','toast'], emoji: '🍞' },
  { words: ['cheese','cheeseboard','cheese night'], emoji: '🧀' },
  { words: ['soup','stew','chili','hotpot'], emoji: '🍲' },
  { words: ['pasta','spaghetti','carbonara'], emoji: '🍝' },
  { words: ['noodles','ramen','pho'], emoji: '🍜' },
  { words: ['rice','risotto','fried rice'], emoji: '🍚' },
  { words: ['sushi','sashimi','sushi night'], emoji: '🍣' },
  { words: ['pizza','pizza night'], emoji: '🍕' },
  { words: ['burger','hamburger','burger night'], emoji: '🍔' },
  { words: ['fries','french fries','hash browns'], emoji: '🍟' },
  { words: ['ice cream','gelato','frozen yogurt','froyo'], emoji: '🍦' },
  { words: ['bbq','barbecue','grill','grilling','meat','beef','lamb','protein','steak night'], emoji: '🍖' },
  { words: ['fish','salmon','tuna','seafood'], emoji: '🐟' },
  { words: ['honey','honey pot'], emoji: '🍯' },
  { words: ['eat out','eating out','restaurant','restaurants','eat at restaurant'], emoji: '🍽️' },
  // home & chores
  { words: ['trash','garbage','take out trash','rubbish'], emoji: '🗑️' },
  { words: ['recycle','recycling','recycling bin'], emoji: '♻️' },
  { words: ['make the bed','make bed','change sheets','bedding','pillow','pillows','pillowcase','blanket','blankets','duvet','comforter','quilt','mattress','bedsheets','bed sheets'], emoji: '🛏️' },
  { words: ['closet','wardrobe','organize closet','capsule wardrobe'], emoji: '🧺' },
  { words: ['filing','file papers','paperwork','organize papers','documents','sort mail','declutter papers'], emoji: '📂' },
  { words: ['car wash','wash car','detail car','car detailing'], emoji: '🚗' },
  { words: ['oil change','gas station','fill gas','petrol','fuel','tire pressure','tyre pressure'], emoji: '⛽' },
  { words: ['shopping','clothes shopping','window shopping','mall','mall trip'], emoji: '🛍️' },
  { words: ['package','packages','parcel','amazon','return package','returns','pick up package','ship package'], emoji: '📦' },
  { words: ['wifi','router','internet','mesh','wifi setup'], emoji: '📡' },
  { words: ['thermostat','air filter','furnace filter','heating filter','ac filter','heater','space heater','radiator','humidifier','dehumidifier','air purifier','air conditioner','furnace'], emoji: '🌡️' },
  { words: ['battery','batteries','charger','replace batteries'], emoji: '🔋' },
  { words: ['backup','backups','back up','cloud backup','icloud','google photos'], emoji: '☁️' },
  { words: ['locksmith','keys','spare key','new lock'], emoji: '🔑' },
  { words: ['insurance','renew insurance','car insurance','health insurance','home insurance'], emoji: '🛡️' },
  { words: ['license','licence','renew license','renew licence','registration','id renewal'], emoji: '🪪' },
  { words: ['visa','passport','renew passport','visa run','passport application'], emoji: '🛂' },
  { words: ['taxes','tax','file taxes','tax return','tax filing'], emoji: '🧾' },
  { words: ['smoke detector','carbon monoxide','alarm test','alarm battery'], emoji: '🔔' },
  { words: ['lightbulb','light bulbs','bulb','led bulbs'], emoji: '💡' },
  { words: ['house cleaning service','cleaning service'], emoji: '🧹' },
  // learning & hobbies
  { words: ['chess','chess puzzle','chess practice'], emoji: '♟️' },
  { words: ['puzzle','puzzles','jigsaw','crossword','sudoku','jigsaw puzzle'], emoji: '🧩' },
  { words: ['typing','touch typing','typing practice','keyboard'], emoji: '⌨️' },
  { words: ['violin','viola','cello','clarinet','harmonica','orchestra'], emoji: '🎻' },
  { words: ['compose','composing','music theory','ear training','produce music','producing','beat making'], emoji: '🎼' },
  { words: ['video edit','editing','edit video','montage','video editing'], emoji: '🎞️' },
  { words: ['design','designing','graphic design','ui design','figma','logo','poster','branding'], emoji: '🖌️' },
  { words: ['woodworking','carpentry','wood work'], emoji: '🪚' },
  { words: ['ceramics','ceramic class','pottery','hand building'], emoji: '🏺' },
  // faith (already ships prayer-time anchors — a few more names)
  { words: ['masjid','jummah','jumuah','congregational prayer','taraweeh','tahajjud','qiyam','itikaf'], emoji: '🕌' },
  { words: ['seerah','hadith','hadith study','islamic study','tazkiyah','islamic course'], emoji: '📖' },
  // health
  { words: ['blood pressure','bp check','blood test','bloodwork','lab work','blood work','test results'], emoji: '🩺' },
  { words: ['vaccine','vaccination','booster','flu shot','immunization'], emoji: '💉' },
  { words: ['eye exam','optometrist','eye check','vision test'], emoji: '👁️' },
  { words: ['massage','massaging','self massage','foam roll','foam rolling','neck massage'], emoji: '💆' },
  { words: ['sauna','steam room','hot tub','jacuzzi','sauna session'], emoji: '🧖' },
  // screen & tech
  { words: ['debug','debugging','bug','bugs','troubleshoot','troubleshooting'], emoji: '🐛' },
  { words: ['github','git commit','pull request','open source','pr review','code review'], emoji: '🐙' },
  { words: ['website','web dev','web development','wordpress','landing page','seo'], emoji: '🌐' },
  { words: ['server','deploy','deployment','docker','aws','devops','infrastructure'], emoji: '🖥️' },
  { words: ['database','sql','data modeling'], emoji: '🗄️' },
  { words: ['excel','google sheets','spreadsheet','spreadsheets'], emoji: '📊' },
  { words: ['documentation','docs','readme','technical writing'], emoji: '📄' },
  { words: ['message','messages','texting','text message','whatsapp','telegram','imessage','sms'], emoji: '💬' },
  { words: ['voice note','voice notes','voice memo','dictation','transcribe'], emoji: '🎙️' },
  // money
  { words: ['net worth','rebalance','portfolio review','rebalancing'], emoji: '📈' },
  { words: ['stocks','stock market','trading','crypto','bitcoin','cryptocurrency','day trading'], emoji: '💹' },
  { words: ['coupon','coupons','discount','cashback'], emoji: '🏷️' },
  // travel
  { words: ['packing','pack bag','pack bags','pack suitcase','suitcase'], emoji: '🧳' },
  { words: ['flight','flights','boarding pass','check in flight','airport'], emoji: '✈️' },
  { words: ['hotel','hotel booking','reservation','itinerary','airbnb'], emoji: '🏨' },
  { words: ['road trip','roadtrip','road trip planning'], emoji: '🚗' },
  { words: ['map','maps','route','navigation','directions'], emoji: '🗺️' },
  // social & life
  { words: ['gift','gifts','gift wrap','gift buying','gift card'], emoji: '🎁' },
  { words: ['wedding','anniversary','engagement'], emoji: '💍' },
  { words: ['party','parties','get together','gathering'], emoji: '🎉' },
  { words: ['farewell','send off','goodbye'], emoji: '👋' },
  { words: ['hospital','urgent care','er visit','hospital visit'], emoji: '🏥' },
  { words: ['apologize','apology','forgive','forgiveness','make amends'], emoji: '🕊️' },
  { words: ['call mom','call dad','call parents','call grandma','call grandpa','call family'], emoji: '☎️' },
  // work & time
  { words: ['timesheet','time tracking','clock in','clock out','punch in'], emoji: '🕰️' },
  { words: ['plan tomorrow','plan next day','evening review','end of day review','plan next week'], emoji: '📋' },
  // weather & misc
  { words: ['umbrella','rain','rainy'], emoji: '☔' },
  { words: ['snow','shovel snow','snow shovel','winter gear'], emoji: '❄️' },
  { words: ['vision board','mood board','collage'], emoji: '🖼️' },
  { words: ['early night','early to bed'], emoji: '🌙' },
  { words: ['delete instagram','delete social media','delete apps','delete app','delete tiktok'], emoji: '🚫' },
  // abstract — unicode symbols where no object emoji fits
  { words: ['resolution','resolutions','intention','intentions','resolve','mindset'], emoji: '⭐' },
  { words: ['audit','check in','check-in','evaluate','assess','scorecard'], emoji: '🔎' },
];

let _suggestTimer = null;
let _detailSuggestTimer = null;
let _emojiUserEdited = false;
let _detailEmojiUserEdited = false;
let _detailEmojiAtOpen = '';

// Words that usually modify an activity (time of day, frequency, generic
// time units). These only win when nothing more specific matches, so
// "morning run" -> 🏃 not 🌅 and "spend time with mom" -> 👨‍👩‍👧‍👦 not ⏳.
const _MODIFIER_WORDS = new Set([
  'morning','evening','night','nighttime','afternoon','midday','noon','dawn','sunrise','sunset','early','wake','waking','today','tonight','tomorrow','daily','weekly','biweekly','monthly','quarterly','yearly','annual','annually',
  'time','times','day','days','week','weeks','month','months','year','years','minute','minutes','hour','hours'
]);

// Neutral fallbacks when the name matches nothing. Kept out of the keyword
// map so an unmatched name never steals a mapped activity emoji.
const GENERIC_EMOJIS = ['🔥','🌟','📌','🏆','✨','💫','🌈','🍀','⚡','🌻','🦋','🌊','🌸','🧿','🎈','🏵️','🪐','🥇'];

function uniqueEmojiList(list){
  const seen = new Set();
  const out = [];
  for(const emoji of list){
    if(!emoji || seen.has(emoji))continue;
    seen.add(emoji);
    out.push(emoji);
  }
  return out;
}

// Common daily-life emojis shown first in the compact picker.
// Remaining keyword-map emojis append so every auto-suggest pick is also tappable.
const COMMON_PICKER_EMOJIS = [
  '🏃','🚶','🏋️','🤸','🧘','🏊','🚴','💃','🛌','🌅','👟','🧍','🧗','🏄','⛷️','🛹','🚣','🥊','🥋',
  '⚽','🏀','🎾','⛳','🏐','⚾','🏓','🏸','🎣','🎳','🎯',
  '💊','💧','🏥','🩺','💉','🧠','💪','❤️','🧊','🧖','💆','🧴','🚿','🪥','💅','💇','🪒','💄','⚖️','🛏️',
  '☕','🍵','🥤','🍳','🍽️','🥗','🍎','🍌','🍇','🍓','🥕','🥬','🍞','🧀','🥚','🍝','🍚','🍣','🍕','🍔','🍟','🍪','🍰','🍫','🍦','🍱','🥡','🍖','🐟','🍯','🧃','🍷','🍺',
  '💼','💻','📧','📱','📚','📖','✍️','📝','🎓','📋','✅','⏰','⏳','📊','📈','💡','📰','⌨️','🖥️','📁','📄','💬','🤝','🚀',
  '🏠','🧹','👕','🛒','🧺','🗑️','🔧','🔑','📦','🌱','🧸','👶','🍼','🚗','🛍️','🔔',
  '🙏','👥','👨‍👩‍👧‍👦','💙','☎️','🎁','🎉','🎂','👋','💍',
  '🎸','🎨','📸','🎮','🎧','🎵','🎬','📺','🧩','♟️','🎤','🎻','🖌️','✂️','🎭',
  '🌳','🌸','🌻','🍀','🌈','🌊','🦋','☀️','🌙','⭐','☔','❄️','🌴','🌍','🐶','🐱','🐾','🐕',
  '🧳','✈️','🏨','🗺️',
  '😀','😊','🙂','😎','🤩','🥳','😅','😇','🤔','😴','🤗','🙌','👍','👏','🫶','💯',
  '🔥','🌟','📌','🏆','✨','💫','🧿','🎈','🏵️','🪐','🥇','⚡','🚫','⛔','🚭'
];
const PICKER_EMOJIS = uniqueEmojiList([
  ...COMMON_PICKER_EMOJIS,
  ...EMOJI_MAP.map(entry => entry.emoji),
  ...GENERIC_EMOJIS
]);

// Fuzzy index: single-word keywords bucketed by length so a misspelled word
// only ever compares against keywords of a similar size. Built once at load.
const _WORD_BY_LEN = new Map();
(function buildFuzzyIndex(){
  for(const entry of EMOJI_MAP){
    for(const raw of entry.words){
      const kw = raw.toLowerCase().trim();
      if(kw.includes(' ') || kw.length < 4 || !/^[\p{L}\p{N}]+$/u.test(kw))continue;
      let bucket = _WORD_BY_LEN.get(kw.length);
      if(!bucket){bucket = [];_WORD_BY_LEN.set(kw.length,bucket);}
      bucket.push({kw,emoji:entry.emoji,modifier:_MODIFIER_WORDS.has(kw)});
    }
  }
})();

// Strip punctuation off the ends of a word ("run!" -> "run") so trailing
// !,?.,: never break a match. Internal hyphens like "check-up" are kept.
function _normalizeWord(w){
  return w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'');
}

// Levenshtein distance with an early bail-out at maxDist — the common case
// (distance too big) exits after the first row that can no longer recover.
function _editDistance(a,b,maxDist){
  if(a === b)return 0;
  const aLen = a.length, bLen = b.length;
  if(aLen === 0)return bLen;
  if(bLen === 0)return aLen;
  if(aLen - bLen > maxDist || bLen - aLen > maxDist)return Infinity;
  let prev = new Array(bLen + 1);
  let cur = new Array(bLen + 1);
  for(let j = 0; j <= bLen; j++)prev[j] = j;
  for(let i = 1; i <= aLen; i++){
    cur[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for(let j = 1; j <= bLen; j++){
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let v = prev[j] + 1;
      const d1 = cur[j - 1] + 1;
      if(d1 < v)v = d1;
      const d2 = prev[j - 1] + cost;
      if(d2 < v)v = d2;
      cur[j] = v;
      if(v < rowMin)rowMin = v;
    }
    if(rowMin > maxDist)return Infinity;
    const t = prev; prev = cur; cur = t;
  }
  return prev[bLen];
}

// Same-length first-letter swap with an identical remainder is a different
// word ("wakeup"/"makeup"), not a typo. Other close edits, including a
// leading extra letter ("vvorkout"), may still match.
function _fuzzyStemOk(word, kw){
  if(!word || !kw)return false;
  if(word[0] === kw[0])return true;
  return !(word.length === kw.length && word.slice(1) === kw.slice(1));
}

// High-confidence fuzzy match for one misspelled word. Only accepts close
// edits (distance 1 for length >= 5; 2 for length >= 8) against keywords of
// nearly the same length, and rejects ties between different emojis as too
// ambiguous. Requiring length >= 5 avoids false collisions between distinct
// short English words ("gold"/"golf", "rich"/"rice", "slow"/"snow", "melt"/"meat").
function _fuzzyEmojiFor(word){
  const len = word.length;
  if(len < 5 || len > 16 || /^\p{N}+$/u.test(word))return null;
  const maxDist = len >= 8 ? 2 : 1;
  let best = null;          // {emoji, dist, len, modifier}
  let tieEmojis = null;
  for(let dl = -1; dl <= 1; dl++){
    const bucket = _WORD_BY_LEN.get(len + dl);
    if(!bucket)continue;
    for(const cand of bucket){
      const dist = _editDistance(word, cand.kw, maxDist);
      if(dist < 1 || dist > maxDist)continue;
      if(!_fuzzyStemOk(word, cand.kw))continue;
      if(!best || dist < best.dist || (dist === best.dist && !cand.modifier && best.modifier)){
        best = {emoji:cand.emoji,dist,len:cand.kw.length,modifier:cand.modifier,fuzzy:true};
        tieEmojis = new Set([cand.emoji]);
      }else if(dist === best.dist && !(cand.modifier && !best.modifier)){
        tieEmojis.add(cand.emoji);
      }
    }
  }
  if(!best || (tieEmojis && tieEmojis.size > 1))return null;
  return best;
}

// Best fuzzy match across all words. Prefers non-modifier keywords (so
// "moring excersise" -> 🏋️, not 🌅), then the closest edit, then word order.
// Returns the match detail ({emoji, dist, len, modifier, fuzzy}) or null.
function _fuzzyEmoji(words){
  let best = null;
  for(const w of words){
    const cand = _fuzzyEmojiFor(w);
    if(!cand)continue;
    const candKey = cand.modifier ? 1 : 0;
    const bestKey = best ? (best.modifier ? 1 : 0) : 2;
    if(!best || candKey < bestKey || (candKey === bestKey && cand.dist < best.dist)){
      best = cand;
    }
  }
  return best;
}

const _INFLECTION_SUFFIX_RE = /^(?:s|es|ed|ing|er|ers|or|ors|ly|y|al|ic|ion|tion|ment|ness|ful|less|ist|ism|ry|ery|ary|able|ible)?$/;

function _keywordHitsWord(word, kw){
  if(word === kw)return true;
  if(kw.length >= 3 && emojiWordForms(word).includes(kw))return true;
  // Short keywords ("no", "tea", "run") must be exact or an inflection —
  // otherwise "notebook" becomes 🚫 and "team" becomes 🍵. Longer keywords
  // only accept inflected/derived suffixes so "billiards" never hits "bill"
  // and "planet" never hits "plane".
  return kw.length >= 4 && word.startsWith(kw) && _INFLECTION_SUFFIX_RE.test(word.slice(kw.length));
}

function _nameWords(name){
  const lower = name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').trim();
  const out = [];
  const seen = new Set();
  const add = w => {
    const n = _normalizeWord(w);
    if(!n || seen.has(n))return;
    seen.add(n);
    out.push(n);
  };
  for(const raw of lower.split(/\s+/).filter(Boolean)){
    add(raw);
    if(raw.includes('-'))raw.split('-').forEach(add);
  }
  return {lower, words:out};
}

// PURE: alias-table match split into exact/phrase hits vs last-resort fuzzy
// typo hits, with the matched keyword's length so callers can tell a specific
// hit from an incidental one and let the full Unicode CLDR catalog run before
// any fuzzy typo guess.
function findEmojiMatchDetail(name, opts = {}){
  if(!name || !name.trim())return null;
  const {lower, words:normWords} = _nameWords(name);
  let bestPhrase = null;   // multi-word phrase (most specific)
  let bestStrong = null;   // single non-modifier keyword
  let bestWeak = null;     // single modifier keyword
  const claimed = new Set();
  for(const entry of EMOJI_MAP){
    for(const keyword of entry.words){
      const kw = keyword.toLowerCase();
      if(kw.includes(' ')){
        if(lower.includes(kw) && (!bestPhrase || kw.length > bestPhrase.len))bestPhrase = {emoji:entry.emoji,len:kw.length,fuzzy:false};
        continue;
      }
      const hit = normWords.find(w => _keywordHitsWord(w, kw));
      if(!hit)continue;
      claimed.add(hit);
      if(_MODIFIER_WORDS.has(kw)){
        if(!bestWeak || kw.length > bestWeak.len)bestWeak = {emoji:entry.emoji,len:kw.length,fuzzy:false,modifier:true};
      }else{
        if(!bestStrong || kw.length > bestStrong.len)bestStrong = {emoji:entry.emoji,len:kw.length,fuzzy:false};
      }
    }
  }
  if(bestPhrase)return bestPhrase;
  if(bestStrong)return bestStrong;
  if(!opts.exactOnly){
    const fuzzy = _fuzzyEmoji(normWords.filter(w => !claimed.has(w)));
    if(fuzzy)return fuzzy;
  }
  if(bestWeak)return bestWeak;
  return null;
}

function findEmojiMatch(name){
  return findEmojiMatchDetail(name)?.emoji || null;
}

// PURE: a stable generic from the name so unmatched habits still get an
// emoji, and the same name always picks the same chip.
function pickGenericEmoji(name){
  const text = (name || '').trim();
  if(!text || !GENERIC_EMOJIS.length)return null;
  let hash = 2166136261;
  for(let i = 0; i < text.length; i++){
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return GENERIC_EMOJIS[(hash >>> 0) % GENERIC_EMOJIS.length];
}

// ── General-English catalog tier ─────────────────────────────────────────
// Every Unicode 17.0 base concept (~1,500 non-flag concepts) is indexed by
// its official name AND official Unicode CLDR English annotations, with
// bidirectional English morphology, IDF specificity weighting, and compound
// analysis. This maps general English (concrete nouns, verbs, adjectives,
// concepts, and multi-word phrases) to emojis without per-domain rules.
const EMOJI_STOPWORDS = new Set([
  'a','an','the','this','that','these','those','to','for','of','in','on','at','by','with','and','or','but','so','from','into','onto','about','as',
  'before','after','during','without','instead','back','away','around','over','under','through','between','until','while',
  'my','our','your','their','his','her','its','me','we','you','i','it','them','us','him',
  'do','does','did','get','gets','go','goes','make','makes','take','takes','put','puts','be','am','is','are','was','were','have','has','had',
  'every','each','daily','weekly','monthly','new','some','more','less','least','very','really','just','then','than','too','also','up','out','off','down','again','please',
  'one','two','three','four','five','six','seven','eight','nine','ten','once','twice','first','second','third',
  'all','any','both','own','same','other','another','few','many','much','such','next','last','long','short','big','small','little','old','good','bad','best','better','well','still','already','always','ever','here','there','now','later','soon','thing','things','stuff','bit','lot','way','part'
]);

// Light English inflection & derivation stripping: produces plausible base
// forms on both input and catalog sides ("crying" <-> "cry", "volcanoes" ->
// "volcano", "glittery" -> "glitter", "sparkly" -> "sparkle", "leaves" ->
// "leaf", "colour" -> "color"). Splits inflectional forms (plurals, -ing/-ed,
// spelling variants) from derivational forms (-er/-or/-est/-ly/-y) so false
// noun derivations ("sweater" -> "sweat", "corner" -> "corn") never outrank
// literal catalog names or keywords.
function _emojiWordFormsSplit(word){
  const infl = [word];
  const deriv = [];
  const pushI = w => { if(w.length >= 3 && !infl.includes(w))infl.push(w); };
  const pushD = w => { if(w.length >= 3 && !infl.includes(w) && !deriv.includes(w))deriv.push(w); };
  const restore = (w, push) => {
    push(w);
    push(w + 'e');
    // Only English doubled-stop/nasal/liquid consonants (running->run, swimming->swim,
    // stopping->stop), never -ss/-ll/-ff/-zz (crossed->cross, never cros).
    if(w.length >= 3 && w[w.length - 1] === w[w.length - 2] && /[bdgmnprt]$/.test(w))push(w.slice(0, -1));
  };
  if(word.length >= 5 && word.endsWith('ies'))pushI(word.slice(0, -3) + 'y');
  if(word.length >= 5 && word.endsWith('ves')){ pushI(word.slice(0, -3) + 'f'); pushI(word.slice(0, -3) + 'fe'); }
  if(word.length >= 4 && word.endsWith('es')){ pushI(word.slice(0, -2)); pushI(word.slice(0, -1)); }
  if(word.length >= 4 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word))pushI(word.slice(0, -1));
  if(word.length >= 6 && word.endsWith('ing'))restore(word.slice(0, -3), pushI);
  if(word.length >= 5 && word.endsWith('ed') && !word.endsWith('eed')){
    if(word.endsWith('ied'))pushI(word.slice(0, -3) + 'y');
    restore(word.slice(0, -2), pushI);
  }
  // British spellings the Unicode names don't use.
  if(word.length >= 5 && word.endsWith('our'))pushI(word.slice(0, -3) + 'or');
  if(word.length >= 6 && word.endsWith('ise'))pushI(word.slice(0, -3) + 'ize');
  if(word.length >= 6 && word.endsWith('re') && !/[aeiou]re$/.test(word))pushI(word.slice(0, -2) + 'er');
  // Derivational suffixes (-er/-or/-est/-ly/-y): kept at lower priority so
  // "glittery" -> "glitter" still works while "sweater" never beats "knit".
  if(word.length >= 5 && word.endsWith('er'))restore(word.slice(0, -2), pushD);
  if(word.length >= 5 && word.endsWith('or'))restore(word.slice(0, -2), pushD);
  if(word.length >= 7 && word.endsWith('est'))restore(word.slice(0, -3), pushD);
  if(word.length >= 6 && word.endsWith('ly')){
    const base = word.slice(0, -2);
    pushD(base);
    pushD(base + 'le');
    pushD(base + 'e');
  }
  if(word.length >= 6 && word.endsWith('y') && !word.endsWith('ly'))restore(word.slice(0, -1), pushD);
  return {infl, deriv, all:[...infl, ...deriv]};
}

function emojiWordForms(word){
  return _emojiWordFormsSplit(word).all;
}

// Light/meta verbs that usually introduce a concrete activity or object in
// multi-word titles ("learn to swim", "spend time with mom", "practice violin",
// "review monthly budget", "check weather", "call my dentist"). When alone or
// preceded by a determiner ("fix my watch", "read a book"), they still match
// normally; as verbs alongside a concrete topic word they yield to it.
const _EMOJI_LIGHT_VERBS = new Set([
  'check','buy','use','try','find','keep','start','open','close','add','help','give','need','want','change','update','bring','grab','order','review','visit','finish','complete','schedule','plan','prep','prepare',
  'learn','practice','spend','organize','call','deep','stop','quit','avoid','limit','reduce','cut'
]);

// Clause-initial imperative verb/noun homonyms ("train for martial arts",
// "train my dog", "shoot hoops", "file tax return", "sign lease agreement",
// "present quarterly slides", "ring my mom", "iron my shirt", "fix laptop",
// "plant herbs", "pack lunch", "match clean socks", "watch tv", "pick flowers").
// Demoted ONLY when at position 0 without a preceding determiner AND another
// concrete topic exists, so noun uses ("take the train", "buy birthday present",
// "water the plants", "gold ring", "apple watch", "guitar pick") stay full weight.
// Generic/phrasal-only verbs that should NOT trigger unrelated CLDR keyword
// hits ("throw out junk" -> 🤮 "throw up") when followed by a concrete object.
const _EMOJI_LEADING_VERBS = new Set([
  'train','study','fix','file','sign','present','shoot','ring','iron','pick','drop','catch','hit','brush','pack','match','plant','work','watch','show','set','throw','put','get','make','take','keep','leave','turn','run','move','hold','bring','pull','push'
]);

// English surface-syntax cues preserved from raw tokens before stopword
// stripping so general English verb-object vs noun uses are distinguished
// automatically without per-word rules ("train my dog" vs "take the train",
// "book a haircut" vs "read a book", "watch the baby" vs "fix my watch",
// "pick up groceries" vs "guitar pick").
const _EMOJI_DETERMINERS = new Set([
  'a','an','the','my','our','your','their','his','her','its','this','that','these','those'
]);
const _EMOJI_VERB_PARTICLES = new Set([
  'up','off','out','down','away','back'
]);
const _EMOJI_GOAL_PREPS = new Set([
  'for','to'
]);

// Action verbs whose concrete object usually defines the best icon when paired
// with a specific noun ("eat fish and chips" -> 🐟, "paint my nails" -> 💅,
// "feed the fish" -> 🐟, "clean the car" -> 🚗, "pay rent" -> 🧾). They stay
// strong when alone or paired with a general/matching object ("eat dinner", "paint").
const _EMOJI_OBJECT_PREF_VERBS = new Set([
  'eat','drink','cook','feed','water','play','paint','clean','wash','fold','brew','bake','read','write','walk','run','wear','send','listen','pay','chop','slice','roast','grill','fry','boil','pour','serve'
]);

// Neutral wrapper / carrier tokens inside official Unicode names ("person
// swimming", "melting face", "pirate flag", "oil drum", "chocolate bar") that
// do not narrow the core meaning the way concrete modifiers ("railway car",
// "water buffalo", "french fries", "bus stop", "police car") do.
const _EMOJI_NAME_WRAPPERS = new Set([
  'person','face','sign','flag','symbol','mark','drum','bar',
  'with','without','in','of','on','and','the','a','to','at','for'
]);

const _EMOJI_PREP_SPLIT = new Set(['with','without','in','of','on','at','over','under']);

// Measure how much of an official Unicode name is UNMENTIONED in the input:
// - Tokens after "with"/"without" ("beach with umbrella", "teacup without handle")
//   are accessory descriptions (0.35 weight) so "beach" still prefers 🏖️ over 🐋.
// - In "MODIFIER HEAD" names ("french fries", "water buffalo", "railway car"),
//   matching ONLY the modifier while missing the head noun ("french" without
//   "fries") carries a stronger mismatch penalty than matching the head noun.
function _emojiExtraNameQualifiers(tokens, matchedTokenSet, isSymbolButton){
  let prepSeen = false;
  let coreTokens = [];
  let extra = 0;
  for(const t of tokens){
    if(_EMOJI_PREP_SPLIT.has(t)){ prepSeen = true; continue; }
    if(!prepSeen && (isSymbolButton || t.length > 1) && !_EMOJI_NAME_WRAPPERS.has(t))coreTokens.push(t);
    if((!isSymbolButton && t.length <= 1) || matchedTokenSet.has(t) || _EMOJI_NAME_WRAPPERS.has(t))continue;
    extra += prepSeen ? 0.35 : 1;
  }
  const head = coreTokens.length >= 2 ? coreTokens[coreTokens.length - 1] : null;
  const missedHead = Boolean(head && !matchedTokenSet.has(head));
  return {extra, missedHead};
}

const _SYMBOL_BUTTON_RE = /^japanese\b|\bbutton$|^keycap\b|^squared\b/;
let _emojiConceptIndex = null;
let _emojiConceptClusters = null;

// Compact index over the Unicode 17.0 + CLDR catalog in catalog order: base
// concepts only (no skin-tone variants, no "man/woman X" once neutral "X"
// exists), each with official name forms, CLDR keyword forms, and IDF weights.
function emojiConceptIndex(){
  if(_emojiConceptIndex)return _emojiConceptIndex;
  if(!_emojiCatalogRows)return null;
  const rows = _emojiCatalogRows
    .filter(row => row && row.emoji && row.name && row.group && !/[\u{1F3FB}-\u{1F3FF}]/u.test(row.emoji))
    // Only the skin-tone suffix is dropped; "family: man, woman, boy" keeps
    // its components so it never masquerades as the plain "family" name.
    .map(row => ({
      ...row,
      countryFlag: /^flag: /i.test(row.name),
      name: row.name
        .replace(/^flag: /, '')
        .replace(/: (?:light|medium-light|medium|medium-dark|dark) skin tone$/, '')
        .toLowerCase().replace(/[“”]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(),
      kwRaw: String(row.kw || '')
    }))
    .filter(row => row.name);
  const names = new Set(rows.map(row => row.name));
  const items = [];
  const byName = new Map();
  const byEmoji = new Map();
  const tokenSet = new Set();
  const formSet = new Set();
  const inflFormSet = new Set();
  const df = new Map();
  for(const row of rows){
    // Keep the neutral "astronaut"/"person running", drop "man astronaut",
    // "woman astronaut", "man running", "woman running".
    const gendered = /^(?:man|woman) (.+)$/.exec(row.name);
    if(gendered && (names.has(gendered[1]) || names.has(`person ${gendered[1]}`)))continue;
    const tokens = row.name.split(' ').filter(Boolean);
    if(!tokens.length)continue;
    const kwPhrases = row.kwRaw ? row.kwRaw.split('|').map(s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean) : [];
    // Separate single-word CLDR keywords ("glitter", "wizard", "dinosaur", "plane")
    // from tokens inside multi-word CLDR phrases ("super bowl", "hot dog") so a
    // partial phrase word like "super" does not hijack "superhero" with 🏈.
    const kwSingle = [...new Set(kwPhrases.filter(p => !p.includes(' ') && p.length >= 2 && !tokens.includes(p)))];
    const kwSingleSet = new Set(kwSingle);
    const kwMultiTokens = [...new Set(kwPhrases.filter(p => p.includes(' ')).flatMap(p => p.split(' ')).filter(t => t.length >= 2 && !tokens.includes(t) && !kwSingleSet.has(t)))];
    const kwTokens = [...kwSingle, ...kwMultiTokens];
    const nameForms = new Set();
    const nameInflForms = new Set();
    for(const t of tokens){
      const sp = _emojiWordFormsSplit(t);
      for(const f of sp.infl){ nameForms.add(f); nameInflForms.add(f); }
      for(const f of sp.deriv)nameForms.add(f);
    }
    const kwForms = new Set();
    const kwInflForms = new Set();
    for(const t of kwSingle){
      const sp = _emojiWordFormsSplit(t);
      for(const f of sp.infl){ kwForms.add(f); kwInflForms.add(f); }
      for(const f of sp.deriv)kwForms.add(f);
    }
    const symbolButton = _SYMBOL_BUTTON_RE.test(row.name);
    const item = {
      emoji:row.emoji, name:row.name, group:row.group,
      tokens, nameForms, nameInflForms, kwPhrases, kwSingle, kwSingleSet, kwTokens, kwForms,
      flag:row.countryFlag, symbolButton, isSymbol:row.group === 'Symbols', order:items.length
    };
    items.push(item);
    if(!item.flag){
      const docTokens = new Set([...tokens, ...kwSingle]);
      for(const t of docTokens){
        tokenSet.add(t);
        df.set(t, (df.get(t) || 0) + 1);
      }
      for(const f of nameForms)formSet.add(f);
      for(const f of kwForms)formSet.add(f);
      for(const f of nameInflForms)inflFormSet.add(f);
      for(const f of kwInflForms)inflFormSet.add(f);
    }else{
      for(const t of tokens)tokenSet.add(t);
    }
    const existing = byName.get(row.name);
    if(!existing || (item.flag && !existing.flag) || (existing.symbolButton && !item.symbolButton) || (existing.isSymbol && !item.isSymbol))byName.set(row.name, item);
    if(!byEmoji.has(row.emoji))byEmoji.set(row.emoji, item);
  }
  const nonFlagCount = items.filter(i => !i.flag).length || 1;
  const idf = new Map();
  for(const [t, count] of df){
    idf.set(t, Math.log((nonFlagCount + 1) / (count + 1)) + 1);
  }
  _emojiConceptIndex = {items, byName, byEmoji, tokenSet, formSet, inflFormSet, df, idf, nonFlagCount};
  return _emojiConceptIndex;
}

function _emojiIdf(index, word){
  const direct = index.idf.get(word);
  if(direct !== undefined)return direct;
  return Math.log(index.nonFlagCount + 1) + 1;
}

// Relation between one input content word and a catalog item across official
// name tokens, official name forms, CLDR keyword tokens/forms, and in-progress
// typing prefixes (never input.startsWith(token), which caused "waterfall" ->
// "water buffalo" and "disco" -> "discount").
function _emojiItemWordRelation(cf, item){
  if(item.flag){
    for(const t of item.tokens)if(cf.forms.includes(t))return {tier:4, solid:item.tokens.includes(cf.w), exact:true};
    return null;
  }
  // 1. Literal token in official Unicode name ("superhero", "cat", "volcano")
  if(item.tokens.includes(cf.w))return {tier:4.0, solid:true, exact:true};
  // 2. Inflectional match on official name ("volcanoes" <-> "volcano", "sparkle" <-> "sparkles", "cry" <-> "crying").
  // Input inflected -> catalog token ("crying" -> "cry") scores higher than
  // catalog -ed adjective stripped to input ("tire" -> "tired" in "tired face").
  const inflForms = cf.inflForms || cf.forms;
  for(const f of inflForms){
    if(item.tokens.includes(f)){
      const plural = item.tokens.some(t => cf.w === `${t}s` || cf.w === `${t}es` || t === `${cf.w}s` || t === `${cf.w}es`);
      return {tier:plural ? 3.9 : 3.5, solid:true, exact:true};
    }
  }
  for(const f of inflForms){
    if(item.nameInflForms ? item.nameInflForms.has(f) : item.nameForms.has(f)){
      const plural = item.tokens.some(t => t === `${cf.w}s` || t === `${cf.w}es`);
      if(plural)return {tier:3.9, solid:true, exact:true};
      // Catalog token stripped of -ed matching a base input word ("tire" vs "tired")
      // can be an unrelated homograph; keep below literal CLDR keywords (3.1).
      const edMismatch = item.tokens.some(t => t.endsWith('ed') && !cf.w.endsWith('ed'));
      return {tier:edMismatch ? 2.8 : 3.4, solid:false, exact:true};
    }
  }
  // 3. Literal single-word CLDR keyword ("glitter", "wizard", "boba", "donut", "dinosaur", "disco", "plane", "knit")
  if(item.kwSingleSet.has(cf.w)){
    // Bonus when the official name literally ends with the keyword ("airplane" for "plane", "supervillain" for "villain").
    const nameTail = item.tokens.some(t => t.length > cf.w.length && t.endsWith(cf.w));
    return {tier:nameTail ? 3.4 : 3.1, solid:true, exact:true, fromKw:true};
  }
  // 4. Inflectional match on single-word CLDR keywords ("wizards" -> "wizard", "celebrating" -> "celebrate")
  for(const f of inflForms){
    if(item.kwForms.has(f))return {tier:2.6, solid:false, exact:true, fromKw:true};
  }
  // 5. Derivational match (-er/-or/-ly/-y: "glittery" -> "glitter", "sparkly" -> "sparkle")
  // Kept below literal keywords so false noun derivations ("sweater" -> "sweat") never win.
  const derivForms = cf.derivForms || [];
  for(const f of derivForms){
    if(item.tokens.includes(f) || item.nameForms.has(f))return {tier:2.3, solid:false, exact:true};
    if(item.kwForms.has(f))return {tier:2.2, solid:false, exact:true, fromKw:true};
  }
  // 6. In-progress typing prefix on pictorial official name tokens ("super" -> "superhero", "runni" -> "running")
  if(!item.symbolButton && cf.w.length >= 5){
    for(const t of item.tokens){
      if(t.length > cf.w.length && t.startsWith(cf.w))return {tier:1.6, solid:false, exact:false, prefix:true};
    }
  }
  return null;
}

const _EMOJI_SHIP_PREFIXES = new Set(['space','battle','cruise','steam','war','flag','air','star','pirate','ghost','cargo','mother']);
const _EMOJI_SUFFIX_ING_RE = /^(?:[bcdfghjklmnpqrstvwxyz])\1|^(?:iz|uc|at|er|or|en|if|ish|ul|tor|ed|es|al|ic|iv|os|us|nd|nt|rt|lt|mp|ng|rk|lk|ck|ct|pt|st)ing$/;

// Split an unmatched long English compound ("houseplant", "campfire",
// "birdwatching", "beekeeping", "stargazing", "heartbreak") into two catalog
// components. Requires real catalog tokens on the left (not generated stems
// like "cros"/"wate"), blocks non-maritime "-ship" noun suffixes ("scholarship",
// "friendship"), and rejects Latinate/doubled "-ing" fragments ("organizing",
// "skipping", "reducing", "mentoring").
function _emojiCompoundSplit(word, index){
  if(!index || word.length < 7)return null;
  let best = null;
  for(let i = 3; i <= word.length - 3; i++){
    const left = word.slice(0, i);
    const right = word.slice(i);
    if(right === 'ship' && !_EMOJI_SHIP_PREFIXES.has(left))continue;
    const leftKnown = index.inflFormSet.has(left);
    if(!leftKnown)continue;
    const leftForms = emojiWordForms(left);
    const rightForms = emojiWordForms(right);
    const rightKnown = index.inflFormSet.has(right) || rightForms.some(f => index.inflFormSet.has(f));
    const rightStem = right.endsWith('ing') ? right.slice(0, -3) : '';
    const rightIng = right.endsWith('ing') && right.length >= 6 && /[aeiouy]/i.test(rightStem) && !_EMOJI_SUFFIX_ING_RE.test(right);
    if(!rightKnown && !rightIng)continue;
    const leftCf = {w:left, forms:leftForms};
    const rightCf = {w:right, forms:rightForms};
    const balance = (rightKnown ? 10 : 0) + Math.min(left.length, right.length);
    if(!best || balance > best.balance)best = {leftCf, rightCf, balance, rightIng, rightKnown};
  }
  return best;
}

function _emojiContentWords(name){
  const rawWords = _nameWords(name).words;
  const out = [];
  for(let i = 0; i < rawWords.length; i++){
    const w = rawWords[i];
    if(EMOJI_STOPWORDS.has(w))continue;
    const splitForms = _emojiWordFormsSplit(w);
    const forms = splitForms.all;
    const prev = i > 0 ? rawWords[i - 1] : '';
    const next = i + 1 < rawWords.length ? rawWords[i + 1] : '';
    const precededByDet = _EMOJI_DETERMINERS.has(prev);
    const followedByDet = _EMOJI_DETERMINERS.has(next);
    const followedByParticle = _EMOJI_VERB_PARTICLES.has(next);
    const followedByGoalPrep = _EMOJI_GOAL_PREPS.has(next);
    const isSyntacticVerb = i === 0 && !precededByDet && (followedByDet || followedByParticle);
    const isGoalVerb = i === 0 && !precededByDet && followedByGoalPrep;
    const isLightVerb = !precededByDet && splitForms.infl.some(f => _EMOJI_LIGHT_VERBS.has(f));
    const isLeadingVerb = i === 0 && !precededByDet && splitForms.infl.some(f => _EMOJI_LEADING_VERBS.has(f));
    const isObjPrefVerb = !precededByDet && splitForms.infl.some(f => _EMOJI_OBJECT_PREF_VERBS.has(f));
    out.push({
      w, forms, inflForms:splitForms.infl, derivForms:splitForms.deriv, rawIdx:i,
      precededByDet, followedByDet, followedByParticle, followedByGoalPrep,
      isSyntacticVerb, isGoalVerb, isLightVerb, isLeadingVerb, isObjPrefVerb
    });
  }
  return out;
}

function _emojiIsDemotedRole(cf){
  return _MODIFIER_WORDS.has(cf.w) || cf.isLightVerb || cf.isLeadingVerb || (cf.isSyntacticVerb && cf.w === 'book');
}

function _emojiWordRoleScale(cf, content){
  if(content.length <= 1)return 1.0;
  const hasOtherNonLight = content.some(c => c !== cf && !_emojiIsDemotedRole(c));
  const hasOtherConcrete = content.some(c => c !== cf && !_emojiIsDemotedRole(c) && !c.isObjPrefVerb && !c.isGoalVerb);
  if(hasOtherNonLight){
    if(_MODIFIER_WORDS.has(cf.w))return 0.35;
    if(_emojiIsDemotedRole(cf))return 0.32;
    if(cf.isSyntacticVerb || cf.isGoalVerb)return 0.55;
  }
  if(hasOtherConcrete && cf.isObjPrefVerb)return 0.68;
  return 1.0;
}

function _emojiCoreTopicWords(content){
  const core = content.filter(cf => !_emojiIsDemotedRole(cf));
  return core.length ? core : content.filter(cf => !_MODIFIER_WORDS.has(cf.w));
}

// PURE: the strongest Unicode 17.0 + CLDR concept for a name, or null when no
// word relates cleanly. Uses IDF specificity + CLDR length normalization so
// focused concepts beat generic/tangential tags, prefers pictorial emojis over
// Japanese kanji/text buttons or abstract symbols, and handles English compounds.
function catalogEmojiMatchDetail(name){
  const index = emojiConceptIndex();
  if(!index || !name || !name.trim())return null;
  const content = _emojiContentWords(name);
  if(!content.length)return null;
  const joined = content.map(c => c.w).join(' ');
  const wantsButton = content.some(c => c.w === 'japanese' || c.w === 'keycap');
  const hasCoreTopics = content.some(c => !_emojiIsDemotedRole(c));
  const exact = index.byName.get(joined);
  if(exact && (!exact.symbolButton || wantsButton) && !exact.isSymbol){
    return {emoji:exact.emoji, len:joined.length, strong:true, exactName:true};
  }
  const compounds = new Map();
  for(const cf of content){
    if(cf.w.length >= 7 && !cf.forms.some(f => index.tokenSet.has(f))){
      const split = _emojiCompoundSplit(cf.w, index);
      if(split)compounds.set(cf.w, split);
    }
  }
  let best = null;
  for(const item of index.items){
    if(item.symbolButton && !wantsButton)continue;
    let score = 0, matchedWords = 0, matchedCoreWords = 0, matchedLen = 0, exactWords = 0, solidWords = 0, nameHits = 0;
    let partialOnly = false;
    let matchedConcrete = false;
    const matchedNameTokens = new Set();
    const phraseHit = content.length >= 2 && item.kwPhrases.includes(joined);
    if(phraseHit)score += 6.0;
    // BM25-style keyword density factor: 1..5 focused CLDR keywords get full
    // weight (1.0), so focused concepts (🚗 car|driving|vehicle) beat broader
    // tagged items (🚕 cab|cabbie|car|drive|vehicle|yellow, 🪼 for "burn").
    const kwNorm = 1 / Math.sqrt(Math.max(5, item.kwSingle.length) / 5);
    for(const cf of content){
      const rel = _emojiItemWordRelation(cf, item);
      const roleScale = _emojiWordRoleScale(cf, content);
      const isCore = !_emojiIsDemotedRole(cf);
      const split = compounds.get(cf.w);
      if(split && !item.flag && !item.symbolButton){
        const lRel = _emojiItemWordRelation(split.leftCf, item);
        const rRel = split.rightKnown ? _emojiItemWordRelation(split.rightCf, item) : null;
        if(lRel && rRel && lRel.exact && rRel.exact){
          // Both halves of the compound appear on this emoji ("houseplant" -> 🪴, "heartbreak" -> 💔).
          const lIdf = _emojiIdf(index, split.leftCf.w);
          const rIdf = _emojiIdf(index, split.rightCf.w);
          const compScore = 3.2 * (lIdf + rIdf) * 0.7 * roleScale;
          const directScore = rel ? rel.tier * _emojiIdf(index, cf.forms.find(f => index.idf.has(f)) || cf.w) * (rel.fromKw ? kwNorm : 1.0) * roleScale : 0;
          if(compScore >= directScore){
            score += compScore;
            matchedWords++;
            if(isCore)matchedCoreWords++;
            if(!_emojiIsDemotedRole(cf) && !cf.isObjPrefVerb)matchedConcrete = true;
            matchedLen = Math.max(matchedLen, cf.w.length);
            exactWords++;
            solidWords++;
            if(!lRel.fromKw || !rRel.fromKw){
              nameHits++;
              for(const t of item.tokens)if(split.leftCf.forms.includes(t) || split.rightCf.forms.includes(t) || item.nameForms.has(t))matchedNameTokens.add(t);
            }
            continue;
          }
        }
      }
      if(rel){
        const wIdf = _emojiIdf(index, cf.forms.find(f => index.idf.has(f)) || cf.w);
        const density = rel.fromKw ? kwNorm : 1.0;
        score += rel.tier * wIdf * density * roleScale;
        matchedWords++;
        if(isCore)matchedCoreWords++;
        if(!_emojiIsDemotedRole(cf) && !cf.isObjPrefVerb)matchedConcrete = true;
        if(roleScale >= 1 || matchedLen === 0)matchedLen = Math.max(matchedLen, cf.w.length);
        if(rel.exact)exactWords++;
        if(rel.solid)solidWords++;
        if(!rel.fromKw){
          nameHits++;
          for(const t of item.tokens)if(cf.forms.includes(t) || t.startsWith(cf.w))matchedNameTokens.add(t);
        }
        continue;
      }
      if(split && !item.flag && !item.symbolButton){
        const lRel = _emojiItemWordRelation(split.leftCf, item);
        const rRel = split.rightKnown ? _emojiItemWordRelation(split.rightCf, item) : null;
        if(split.rightIng && lRel && lRel.exact && item.tokens.length <= 2 && !item.isSymbol){
          // `noun + verb-ing` ("birdwatching" -> 🐦, "beekeeping" -> 🐝, "stargazing" -> ⭐).
          const lDf = index.df.get(split.leftCf.w) || 99;
          if(lDf <= 25 && (!lRel.fromKw || item.name === split.leftCf.w || item.kwTokens.includes(split.leftCf.w))){
            score += (lRel.fromKw ? 1.8 : 2.2) * _emojiIdf(index, split.leftCf.w) * roleScale;
            matchedWords++;
            if(isCore)matchedCoreWords++;
            matchedLen = Math.max(matchedLen, split.leftCf.w.length);
            partialOnly = true;
          }
        }else if(!split.rightIng && rRel && rRel.exact && !rRel.fromKw && item.name === split.rightCf.w && split.rightCf.w.length >= 4){
          // Head-noun fallback only when the item IS that exact head noun (never "water buffalo").
          score += 1.6 * _emojiIdf(index, split.rightCf.w) * roleScale;
          matchedWords++;
          if(isCore)matchedCoreWords++;
          matchedLen = Math.max(matchedLen, split.rightCf.w.length);
          partialOnly = true;
        }
      }
    }
    if(matchedWords === 0 && !phraseHit)continue;
    if(item.flag && matchedWords < item.tokens.length)continue;
    // When the title has concrete topic words, never let a demoted leading/
    // phrasal verb alone match via a tangential CLDR keyword ("throw out junk"
    // must not match 🤮 via "throw up", "cut the grass" must not match ✂️).
    if(hasCoreTopics && matchedCoreWords === 0 && !phraseHit && nameHits === 0)continue;
    // Reward covering more of the full habit name. Penalize unmentioned
    // concrete qualifiers in official names ("railway car" != "car", "water
    // buffalo" != "water", "french fries" != "french", "bus stop" != "stop")
    // while keeping neutral wrappers ("person swimming") and "X with Y"
    // ornaments ("beach with umbrella") strong.
    score += 2.5 * (matchedWords / content.length);
    if(nameHits > 0){
      const {extra:extraQuals, missedHead} = _emojiExtraNameQualifiers(item.tokens, matchedNameTokens, item.symbolButton);
      // Do not match a multi-word specific concept ("breast-feeding", "water
      // buffalo", "bus stop") when ONLY a generic verb matched and its concrete
      // qualifier was never mentioned in the title.
      if(extraQuals > 0 && !phraseHit && !matchedConcrete)continue;
      if(extraQuals > 0 && !phraseHit){
        const basePenalty = missedHead ? 0.68 : 0.76;
        score *= Math.pow(basePenalty, Math.min(extraQuals, 3));
      }
      score += 0.9;
      score -= 0.35 * Math.max(0, item.tokens.length - matchedWords);
    }else{
      // Concise-name preference on keyword hits ("airplane" > "small airplane", "fire" > "heart on fire").
      if(item.tokens.length > 1)score *= Math.pow(0.88, Math.min(item.tokens.length - 1, 3));
      score -= 0.12 * Math.max(0, item.tokens.length - 1);
    }
    if(item.symbolButton && !wantsButton)score *= 0.35;
    else if(item.isSymbol && !wantsButton)score *= 0.82;
    const better = !best || score > best.score + 1e-9
      || (Math.abs(score - best.score) <= 1e-9 && (solidWords > best.solidWords
        || (solidWords === best.solidWords && (nameHits > best.nameHits
          || (nameHits === best.nameHits && (matchedLen > best.matchedLen
            || (matchedLen === best.matchedLen && (item.name.length < best.item.name.length
              || (item.name.length === best.item.name.length && item.order < best.item.order)))))))));
    const strong = !partialOnly && !item.symbolButton && !item.isSymbol && solidWords === content.length
      && (phraseHit || (nameHits === content.length && matchedWords === item.tokens.length));
    if(better)best = {item, score, len:matchedLen, solidWords, nameHits, exactWords, matchedWords, matchedCoreWords, matchedConcrete, partialOnly, strong};
  }
  if(!best || best.score <= 0)return null;
  return {emoji:best.item.emoji, len:best.len, score:best.score, matchedWords:best.matchedWords, matchedCoreWords:best.matchedCoreWords, matchedConcrete:best.matchedConcrete, strong:best.strong, partialOnly:best.partialOnly, exactWords:best.exactWords};
}

function catalogEmojiMatch(name){
  return catalogEmojiMatchDetail(name)?.emoji || null;
}

// Role-aware habit alias lookup for the full habit name. Keeps findEmojiMatch
// backwards-compatible for unit tests while ensuring multi-word habit titles
// let concrete nouns/activities beat leading/meta verbs ("train for martial
// arts" -> 🥋, "learn to swim" -> 🏊, "spend time with mom" -> 👨‍👩‍👧‍👦,
// "paint my nails" -> 💅, "feed the fish" -> 🐟, "fix my watch" -> ⌚).
function _findFullPhraseAliasDetail(name){
  if(!name || !name.trim())return null;
  const index = emojiConceptIndex();
  const {lower} = _nameWords(name);
  const content = _emojiContentWords(name);
  const coreWords = _emojiCoreTopicWords(content);
  let bestPhrase = null;
  let bestWord = null;
  for(const entry of EMOJI_MAP){
    let entryCoreHits = 0;
    const singleKws = entry.words.map(w => w.toLowerCase()).filter(k => !k.includes(' '));
    for(const cf of coreWords){
      if(singleKws.some(k => _keywordHitsWord(cf.w, k)))entryCoreHits++;
    }
    for(const keyword of entry.words){
      const kw = keyword.toLowerCase();
      if(kw.includes(' ')){
        if(lower.includes(kw) && (!bestPhrase || kw.length > bestPhrase.len)){
          const kwToks = kw.split(/\s+/).filter(t => !EMOJI_STOPWORDS.has(t));
          const matchedCore = coreWords.filter(cf => kwToks.some(kt => _keywordHitsWord(cf.w, kt))).length;
          bestPhrase = {emoji:entry.emoji, len:kw.length, phrase:true, matchedCore:Math.max(1, matchedCore), tier:4, score:10 + kw.length * 0.2, fuzzy:false};
        }
        continue;
      }
      // Prefer a non-demoted syntactic occurrence if the same word appears twice.
      let hitCf = null;
      for(const cf of content){
        if(!_keywordHitsWord(cf.w, kw))continue;
        if(!hitCf || _emojiWordRoleScale(cf, content) > _emojiWordRoleScale(hitCf, content))hitCf = cf;
      }
      if(!hitCf)continue;
      const scale = _emojiWordRoleScale(hitCf, content);
      const isMod = _MODIFIER_WORDS.has(kw) || _MODIFIER_WORDS.has(hitCf.w);
      const isLight = scale <= 0.4 && !isMod;
      const isObjPref = scale > 0.4 && scale < 0.9;
      const tier = isMod ? 0 : isLight ? 1 : isObjPref ? 2 : 3;
      const exactBonus = hitCf.w === kw ? 1.0 : 0.0;
      const idfBoost = index ? _emojiIdf(index, hitCf.forms.find(f => index.idf.has(f)) || hitCf.w) * 1.2 : 0;
      const sc = tier * 100 + entryCoreHits * 6 + idfBoost + exactBonus + kw.length * 0.4;
      if(!bestWord || sc > bestWord.score){
        bestWord = {emoji:entry.emoji, len:kw.length, phrase:false, matchedCore:Math.max(_emojiIsDemotedRole(hitCf) ? 0 : 1, entryCoreHits), matchedConcrete:!isMod && !isLight && !isObjPref, modifier:isMod, light:isLight, objPref:isObjPref, tier, score:sc, fuzzy:false};
      }
    }
  }
  return bestPhrase || bestWord;
}

// A habit name should be refined by Needle 3 when:
// 1. A longer concrete topic word wasn't explained by the lexical match ("feed sourdough starter"), OR
// 2. Multiple distinct concrete topic words appear in the full title and no single
//    match covers them ("book a flight to tokyo", "take the train to work",
//    "no screens before bed", "study for biology exam").
// Single-word confident hits ("superhero", "glitter") and leading-verb + covered-
// topic phrases ("train for martial arts", "pick up groceries", "hit the gym",
// "watch the baby", "fix my watch", "morning run") stay instant with zero flicker.
function _emojiMatchIsWeak(name, matchedLen, opts = {}){
  const content = _emojiContentWords(name);
  const coreTopics = _emojiCoreTopicWords(content);
  const concreteTopics = coreTopics.filter(cf => !cf.isObjPrefVerb && !cf.isGoalVerb && !cf.isSyntacticVerb);
  const effectiveTopics = concreteTopics.length ? concreteTopics : coreTopics;
  if(concreteTopics.length && opts.matchedConcrete === false)return true;
  if(effectiveTopics.some(cf => cf.w.length > matchedLen))return true;
  if(opts.fullPhrase)return false;
  if(effectiveTopics.length >= 2){
    const matchedCore = Number(opts.matchedCoreWords ?? opts.matchedWords) || 1;
    if(matchedCore < effectiveTopics.length)return true;
  }
  return false;
}

// PURE: every lexical tier in priority order, considering the full habit name:
// 1. Exact Unicode concept name or full-coverage name hit ("superhero" -> 🦸, "cats" -> 🐈)
// 2. Multi-word habit phrase or concrete-topic alias ("train for martial arts" -> 🥋,
//    "morning run" -> 🏃, "learn to swim" -> 🏊, "spend time with mom" -> 👨‍👩‍👧‍👦,
//    "paint my nails" -> 💅, "feed the fish" -> 🐟) — unless the Unicode CLDR
//    catalog explains a more concrete or longer concept ("superhero training" -> 🦸,
//    "clean the car" -> 🚗, "fix my watch" -> ⌚, "check weather" -> 🌡️)
// 3. Full Unicode 17.0 + CLDR catalog morphology/keyword/compound match ("glitter" -> 🪩, "wizard" -> 🧙)
// 4. Last-resort fuzzy typo recovery ("meditatoin" -> 🧘, "excersise" -> 🏋️) — only when
//    nothing in exact aliases or the entire Unicode CLDR catalog matched.
function emojiLexicalMatch(name){
  if(!name || !name.trim())return null;
  const catalog = catalogEmojiMatchDetail(name);
  if(catalog?.strong)return {emoji:catalog.emoji, weak:false, source:'exact'};
  const aliasExact = _findFullPhraseAliasDetail(name);
  const catalogBeatsAlias = Boolean(
    catalog && !catalog.partialOnly && aliasExact && !aliasExact.phrase && (
      aliasExact.modifier
      || (aliasExact.light && catalog.matchedConcrete)
      || (aliasExact.objPref && catalog.matchedConcrete && catalog.score >= 8)
      || catalog.matchedCoreWords > aliasExact.matchedCore
      || catalog.len > aliasExact.len
    )
  );
  if(aliasExact && !aliasExact.modifier && !catalogBeatsAlias){
    const coreTopics = _emojiCoreTopicWords(_emojiContentWords(name));
    const phraseCoversAll = Boolean(aliasExact.phrase && (
      aliasExact.matchedCore >= coreTopics.length
      || aliasExact.len >= coreTopics.map(c => c.w).join(' ').length
    ));
    return {
      emoji:aliasExact.emoji,
      weak:_emojiMatchIsWeak(name, aliasExact.len, {fullPhrase:phraseCoversAll, matchedCoreWords:aliasExact.matchedCore, matchedConcrete:aliasExact.phrase || aliasExact.matchedConcrete}),
      source:'alias'
    };
  }
  if(catalog && (!catalog.partialOnly || !aliasExact)){
    return {
      emoji:catalog.emoji,
      weak:Boolean(catalog.partialOnly) || _emojiMatchIsWeak(name, catalog.len, {matchedCoreWords:catalog.matchedCoreWords, matchedConcrete:catalog.matchedConcrete}),
      source:'catalog'
    };
  }
  if(aliasExact){
    return {emoji:aliasExact.emoji, weak:_emojiMatchIsWeak(name, aliasExact.len, {matchedCoreWords:aliasExact.matchedCore, matchedConcrete:aliasExact.matchedConcrete}), source:'alias'};
  }
  const aliasFuzzy = findEmojiMatchDetail(name);
  if(aliasFuzzy){
    return {emoji:aliasFuzzy.emoji, weak:_emojiMatchIsWeak(name, aliasFuzzy.len), source:'alias'};
  }
  return null;
}

function suggestEmojiFor(name){
  if(!name || !name.trim())return null;
  return emojiLexicalMatch(name)?.emoji || pickGenericEmoji(name);
}

// PURE: pick a background color that keeps the (emoji + color) pair unique
// across existing habits. The first user of an emoji gets no color; a later
// collision is disambiguated with the first unused palette color.
function pickUniqueColor(emoji){
  if(!emoji)return '';
  const habits = typeof load === 'function' ? load() : [];
  const occupied = new Set();
  for(const h of habits){
    if(h && (h.emoji || '') === emoji)occupied.add(h.emojiBgColor || '');
  }
  if(occupied.size === 0)return '';
  const tokens = typeof EMOJI_BG_COLOR_TOKENS !== 'undefined' ? EMOJI_BG_COLOR_TOKENS : [];
  const candidates = ['', ...tokens];
  for(const c of candidates){
    if(!occupied.has(c))return c;
  }
  return '';
}

// RENDER: fill one preview tile with the current emoji + selected color (or
// the type's default icon when blank) — exactly what the home tile shows.
function renderPreviewTile(previewId,emojiId,bgId,type){
  const preview = document.getElementById(previewId);
  if(!preview)return;
  const emoji = document.getElementById(emojiId).value.trim();
  const color = typeof selectedEmojiBgColor === 'function'
    ? selectedEmojiBgColor(bgId)
    : '';
  if(emoji){
    preview.textContent = emoji;
    if(color){
      preview.style.background = `var(--${color}-bg)`;
      preview.style.color = `var(--${color}-icon)`;
    }else{
      preview.style.background = 'var(--field-bg)';
      preview.style.color = 'var(--text)';
    }
    return;
  }
  const icon = typeof defaultIcon === 'function' ? defaultIcon(type) : 'ti-heart';
  preview.innerHTML = `<i class="ti ${icon}" aria-hidden="true"></i>`;
  preview.style.background = 'var(--field-bg)';
  preview.style.color = 'var(--text3)';
}

// RENDER: reflect current emoji + selected color in both preview tiles (the
// add sheet's, next to the name, and the detail identity tab's).
function updateEmojiPreview(){
  syncGenericEmojiRows();
  const addType = typeof addAppointmentMode!=='undefined' && addAppointmentMode ? 'event' : typeof selectedType !== 'undefined' ? selectedType : 'keepup';
  renderPreviewTile('ting-emoji-preview','ting-emoji','ting-emoji-bg',addType);
  let detailType = 'keepup';
  if(typeof detailIdx === 'number' && typeof load === 'function'){
    const list = typeof loadReadonly === 'function' ? loadReadonly() : load();
    const h = (list || [])[detailIdx];
    if(h)detailType = isEventItem(h)?'event':h.type;
  }
  renderPreviewTile('detail-emoji-preview','detail-emoji','detail-emoji-bg',detailType);
}

// RENDER: select a background swatch in the add color grid without revealing it.
function selectAddEmojiColor(token){
  const wrap = document.getElementById('ting-emoji-bg');
  if(!wrap)return;
  wrap.querySelectorAll('.emoji-bg-swatch').forEach(el=>{
    const on = (el.dataset.emojiBg || '') === (token || '');
    el.classList.toggle('on',on);
    el.setAttribute('aria-pressed',on ? 'true' : 'false');
  });
  updateEmojiPreview();
}

// RENDER: highlight the quick-pick chip that matches the current field value
// in both sheets (add + detail). Cheap — a handful of nodes.
function syncGenericEmojiRows(){
  for(const [containerId, inputId] of [['ting-generic-emoji','ting-emoji'],['detail-generic-emoji','detail-emoji']]){
    const wrap = document.getElementById(containerId);
    const input = document.getElementById(inputId);
    if(!wrap || !input)continue;
    const val = input.value.trim();
    wrap.querySelectorAll('.generic-emoji-chip').forEach(chip=>{
      const on = chip.textContent === val;
      chip.classList.toggle('on',on);
      chip.setAttribute('aria-pressed',on ? 'true' : 'false');
    });
  }
}

// The catalog is data only: no picker library, fonts, or boot-time fetch.
let _emojiCatalog = null;
let _emojiCatalogRows = null;
let _emojiCatalogPromise = null;
let _emojiCatalogFailed = false;
const _emojiPickers = new Map();
const EMOJI_PICKER_BATCH = 80;

function emojiSearchText(text){
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').split(/[\s:,&-]+/).filter(Boolean);
}

function emojiPickerEntries(groups){
  const aliases = new Map();
  const labels = new Map();
  for(const entry of EMOJI_MAP){
    if(!labels.has(entry.emoji))labels.set(entry.emoji,entry.words[0]);
    aliases.set(entry.emoji,`${aliases.get(entry.emoji) || ''} ${entry.words.join(' ')}`);
  }
  const entries = new Map();
  for(const [group, rows] of groups){
    for(const [emoji, name, kw = ''] of rows){
      const kwSpace = kw ? kw.replace(/\|/g, ' ') : '';
      entries.set(emoji,{emoji,name,group,search:emojiSearchText(`${emoji} ${name} ${kwSpace} ${group} ${aliases.get(emoji) || ''}`)});
    }
  }
  return uniqueEmojiList([...PICKER_EMOJIS,...entries.keys()]).map(emoji =>
    entries.get(emoji) || {emoji,name:labels.get(emoji) || emoji,group:'',search:emojiSearchText(`${emoji} ${aliases.get(emoji) || ''}`)}
  );
}

async function ensureEmojiCatalog(){
  if(_emojiCatalog)return;
  if(_emojiCatalogPromise)return _emojiCatalogPromise;
  _emojiCatalogFailed = false;
  _emojiCatalogPromise = fetch('./lib/emoji/catalog.json').then(response=>{
    if(!response.ok)throw new Error('Emoji catalog unavailable');
    return response.json();
  }).then(data=>{
    _emojiCatalog = emojiPickerEntries(data.groups);
    // Catalog order (grouped by Unicode theme) is what makes concept clusters
    // coherent; the picker list is reordered for browsing.
    _emojiCatalogRows = data.groups.flatMap(([group, rows]) => rows.map(([emoji, name, kw = '']) => ({emoji, name, group, kw})));
    _emojiConceptIndex = null;
    _emojiConceptClusters = null;
  }).catch(()=>{_emojiCatalogFailed = true;}).finally(()=>{
    _emojiCatalogPromise = null;
    for(const state of _emojiPickers.values())refreshEmojiPicker(state);
  });
  for(const state of _emojiPickers.values())refreshEmojiPicker(state);
  return _emojiCatalogPromise;
}

function appendEmojiPickerBatch(state){
  const start = state.wrap.childElementCount;
  const fragment = document.createDocumentFragment();
  for(const entry of state.matches.slice(start,start + EMOJI_PICKER_BATCH)){
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'generic-emoji-chip';
    chip.textContent = entry.emoji;
    chip.title = entry.name;
    chip.setAttribute('aria-label',entry.name);
    chip.tabIndex = -1;
    fragment.appendChild(chip);
  }
  state.wrap.appendChild(fragment);
  syncGenericEmojiRows();
  // One tab stop; arrows navigate the rest, including unloaded batches.
  if(!state.wrap.querySelector('[tabindex="0"]')){
    const first = state.wrap.querySelector('.generic-emoji-chip.on') || state.wrap.firstElementChild;
    if(first)first.tabIndex = 0;
  }
}

function refreshEmojiPicker(state){
  const focusedEmoji = state.wrap.contains(document.activeElement) ? document.activeElement.textContent : null;
  const terms = emojiSearchText(state.search.value.trim());
  const entries = _emojiCatalog || state.fallback;
  const selected = !terms.length ? state.input.value.trim() : '';
  const suggested = !terms.length ? (_needleEmojiSuggestions.get(state.input.id) || []).filter(e=>e && e !== selected) : [];
  const sig = `${terms.join(' ')}|${_emojiCatalog ? 1 : 0}|${_emojiCatalogFailed ? 1 : 0}|${_emojiCatalogPromise ? 1 : 0}|${selected}|${suggested.join(',')}`;
  if(state.lastSig === sig && state.wrap.childElementCount > 0)return;
  state.lastSig = sig;
  state.matches = entries.filter(entry=>terms.every(term=>entry.search.some(word=>word.startsWith(term))));
  // Keep a saved/custom icon and any Needle 3 semantic suggestions easy to find
  // at the top when opening the unfiltered picker.
  if(!terms.length){
    const pinOrder = [selected, ...suggested].filter(Boolean);
    if(pinOrder.length){
      const byEmoji = new Map(state.matches.map(row=>[row.emoji,row]));
      const pinned = [];
      const seen = new Set();
      for(const e of pinOrder){
        if(seen.has(e))continue;
        seen.add(e);
        const found = byEmoji.get(e);
        if(found)pinned.push(found);
        else pinned.push({emoji:e,name:e,group:'',search:[e]});
      }
      state.matches = [...pinned,...state.matches.filter(row=>!seen.has(row.emoji))];
    }
  }
  state.wrap.replaceChildren();
  state.wrap.scrollTop = 0;
  appendEmojiPickerBatch(state);
  if(focusedEmoji){
    const chip = Array.from(state.wrap.children).find(chip=>chip.textContent === focusedEmoji);
    if(chip)chip.focus({preventScroll:true});
  }
  state.status.replaceChildren();
  if(_emojiCatalogFailed){
    state.status.textContent = 'Showing common emoji. Search again or paste any emoji.';
  }else if(!state.matches.length){
    state.status.textContent = _emojiCatalogPromise ? 'Loading emoji…' : 'No emoji found. Try another word or paste one.';
  }
  state.status.hidden = !state.status.textContent;
}

function openEmojiPicker(inputId){
  const state = _emojiPickers.get(inputId);
  if(!state)return;
  state.search.value = '';
  refreshEmojiPicker(state);
  void ensureEmojiCatalog();
  // If Needle 3 is downloaded and we don't yet have semantic suggestions for
  // the current name, compute them to hoist top matches in the picker without
  // overwriting the user's current icon.
  const nameEl = document.getElementById(inputId === 'detail-emoji' ? 'detail-habit-message' : 'ting-message');
  const currentName = nameEl ? nameEl.value.trim() : '';
  const lexical = currentName ? emojiLexicalMatch(currentName) : null;
  // A confident lexical match has nothing to gain from the semantic pass.
  if(currentName && (!lexical || lexical.weak) && !_needleEmojiSuggestions.has(inputId)){
    void suggestEmojiWithNeedle(currentName).then(res=>{
      if(!res || !res.suggestions?.length)return;
      if((nameEl ? nameEl.value.trim() : '') !== currentName)return;
      _needleEmojiSuggestions.set(inputId, res.suggestions);
      if(!state.search.value.trim())refreshEmojiPicker(state);
    });
  }
  // Phones keep the browse grid visible without bringing up a text keyboard.
  const focus = matchMedia('(hover:hover) and (pointer:fine)').matches ? state.search : state.wrap.firstElementChild;
  focus?.focus({preventScroll:true});
}

// RENDER: bounded batches keep thousands of emoji out of the initial DOM.
function renderGenericEmojiRow(containerId, inputId){
  const wrap = document.getElementById(containerId);
  const input = document.getElementById(inputId);
  if(!wrap || !input)return;
  const prefix = inputId.replace(/-emoji$/,'');
  const state = {wrap,input,search:document.getElementById(`${prefix}-emoji-search`),
    status:document.getElementById(`${prefix}-emoji-status`),
    fallback:emojiPickerEntries([]),matches:[]};
  _emojiPickers.set(inputId,state);
  const filter = ()=>{refreshEmojiPicker(state);if(!_emojiCatalog)void ensureEmojiCatalog();};
  state.search.addEventListener('input',event=>{if(!event.isComposing)filter();});
  state.search.addEventListener('compositionend',filter);
  state.search.addEventListener('keydown',event=>{
    if(event.key === 'ArrowDown' || event.key === 'Enter'){
      event.preventDefault();
      wrap.firstElementChild?.focus();
    }
  });
  wrap.addEventListener('scroll',()=>{
    if(wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 100)appendEmojiPickerBatch(state);
  },{passive:true});
  wrap.addEventListener('click',event=>{
    const chip = event.target.closest('.generic-emoji-chip');
    if(!chip || (event.detail !== 0 && typeof isScrollGuarded === 'function' && isScrollGuarded(chip)))return;
    input.value = chip.textContent;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    wrap.querySelectorAll('.generic-emoji-chip').forEach(el=>{el.tabIndex = el === chip ? 0 : -1;});
    updateEmojiPreview();
  });
  wrap.addEventListener('keydown',event=>{
    const chip = event.target.closest('.generic-emoji-chip');
    if(!chip)return;
    const columns = getComputedStyle(wrap).gridTemplateColumns.split(' ').length;
    const moves = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns,Home:-Infinity,End:Infinity};
    if(!(event.key in moves))return;
    event.preventDefault();
    const index = Array.from(wrap.children).indexOf(chip);
    const next = Math.max(0,Math.min(state.matches.length - 1,index + moves[event.key]));
    while(wrap.childElementCount <= next)appendEmojiPickerBatch(state);
    chip.tabIndex = -1;
    const target = wrap.children[next];
    if(target){target.tabIndex = 0;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});}
  });
  if(typeof addScrollGuard === 'function')addScrollGuard(wrap,'y');
  refreshEmojiPicker(state);
}

// ── Needle 3 semantic emoji suggestion ───────────────────────────────────
// Runs only when the on-device model is already downloaded (never triggers a
// download). Uses BOTH Needle 3 surfaces exposed by the PWA worker and the
// native Android bridge (`rankFields` ≤80 fields / ≤13 queries, and `focus`
// ≤16 tools) to understand the FULL habit name across general English:
// 1. Multi-word lexical + CLDR candidate harvest across every content word and
//    phrase (filtering compound noise traps), plus Stage-1 catalog-cluster
//    embedding recall (`rankFields`, mean-centered on PWA) for vocabulary-free
//    or idiomatic titles.
// 2. Stage-2 embedding ranking (`rankFields`, mean-centered on PWA to remove
//    Needle 3's ~0.90 decoder anisotropy cone) scoring the full habit name
//    (and concrete-topic query view when helpful) over up to ≤80 candidates.
// 3. Stage-3 neural cross-attention (`focus` multi-tool selection over ONLY
//    the top 4-6 distinct-concept candidates + explicit `no_match` abstention)
//    so Needle 3 reads the full phrase + candidate meanings together and
//    disambiguates nuanced habits ("learn to swim", "spend time with mom",
//    "paint my nails", "no screens before bed", "feed sourdough starter")
//    while cleanly abstaining on gibberish or low-confidence noise.
const NEEDLE_EMOJI_MIN_LEXICAL_SCORE = 0.3;
const NEEDLE_EMOJI_MIN_SEMANTIC_SCORE = 0.45;
const NEEDLE_EMOJI_MIN_MARGIN = 0.08;
const NEEDLE_EMOJI_CENTERED_MIN_LEXICAL = 0.16;
const NEEDLE_EMOJI_CENTERED_MIN_SEMANTIC = 0.26;
const NEEDLE_EMOJI_CENTERED_MIN_MARGIN = 0.06;
const NEEDLE_EMOJI_FOCUS_MIN_CONF = 0.22;
const NEEDLE_EMOJI_FOCUS_OVERRIDE_CONF = 0.30;
const NEEDLE_EMOJI_FOCUS_SHORTLIST = 5;
const NEEDLE_EMOJI_MAX_FIELDS = 80;
const NEEDLE_EMOJI_CLUSTER_SIZE = 20;
const NEEDLE_EMOJI_LEXICAL_CANDIDATES = 18;
const NEEDLE_EMOJI_CACHE_MAX = 128;
const _needleEmojiCache = new Map();
const _needleEmojiSuggestions = new Map();
let _needleEmojiSeq = 0;
let _detailNeedleEmojiSeq = 0;
let _needleEmojiReady = null;
if(typeof document !== 'undefined')document.addEventListener('tings-needle-state',()=>{ _needleEmojiReady = null; });

function _needleEmojiIsGibberish(text){
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]/g,'');
  if(cleaned.length < 2)return true;
  if(/^(.)\1{2,}$/.test(cleaned))return true;
  if(/^(?:qwerty|asdfg|zxcvb|qazwsx)/.test(cleaned))return true;
  const words = text.toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean);
  if(words.length && words.every(w => w.length >= 4 && !/[aeiouy\u00c0-\u024f]/i.test(w)))return true;
  return false;
}

const _EMOJI_ALIAS_BY_ICON = new Map();
const _EMOJI_ALIAS_WORD_SET = new Set();
for(const entry of EMOJI_MAP){
  const prev = _EMOJI_ALIAS_BY_ICON.get(entry.emoji) || [];
  _EMOJI_ALIAS_BY_ICON.set(entry.emoji, [...prev, ...entry.words]);
  for(const w of entry.words){
    for(const tok of w.toLowerCase().split(/\s+/))if(tok.length >= 2)_EMOJI_ALIAS_WORD_SET.add(tok);
  }
}
function _emojiAliasWords(emoji){
  return _EMOJI_ALIAS_BY_ICON.get(emoji) || [];
}

// Catalog chunks in catalog order (~78 clusters of ~20 emojis, always <= 80 so
// Stage 1 fits in one rankFields call). Every emoji name is preserved for 100%
// catalog coverage while keeping cluster strings compact so Needle 3 embeds
// them quickly and caches them cleanly across queries.
function emojiConceptClusters(){
  if(_emojiConceptClusters)return _emojiConceptClusters;
  const index = emojiConceptIndex();
  if(!index)return [];
  const groups = [];
  let rows = [], group = null;
  for(const item of index.items){
    if(item.flag || item.symbolButton)continue;
    if(rows.length && (item.group !== group || rows.length >= NEEDLE_EMOJI_CLUSTER_SIZE)){groups.push(rows);rows = [];}
    group = item.group;
    rows.push(item);
  }
  if(rows.length)groups.push(rows);
  _emojiConceptClusters = groups.map((rows,i)=>{
    const seen = new Set();
    const terms = [];
    for(const r of rows){
      if(!seen.has(r.name)){ seen.add(r.name); terms.push(r.name); }
    }
    return {id:`c${i}`, rows, text:`${rows[0].group}: ${terms.join(', ')}`};
  });
  return _emojiConceptClusters;
}

// Concise, sharp candidate text from Unicode 17.0 + CLDR + habit aliases.
// Prioritizes any CLDR keyword or habit alias that actually appears in the
// current habit name (so e.g. ✈️ includes "flight" and 🛒 includes "groceries")
// while keeping descriptions concise (~40-80 chars) for Needle 3 speed & focus.
function _needleEmojiAddCandidate(candidates, emoji, lexical, lexScore = 0, queryWordSet = null){
  if(!emoji)return;
  const existing = candidates.get(emoji);
  if(existing){
    if(lexical)existing.lexical = true;
    if(lexScore > existing.lexScore)existing.lexScore = lexScore;
    return;
  }
  if(candidates.size >= NEEDLE_EMOJI_MAX_FIELDS)return;
  const index = emojiConceptIndex();
  const item = index?.byEmoji.get(emoji);
  const alias = _emojiAliasWords(emoji);
  const kwList = [];
  const seenKw = new Set(item?.tokens || []);
  const pushKw = w => {
    const clean = String(w || '').trim().toLowerCase();
    if(!clean || seenKw.has(clean))return;
    seenKw.add(clean);
    kwList.push(clean);
  };
  if(queryWordSet && queryWordSet.size){
    const matchesQuery = w => {
      const toks = String(w || '').toLowerCase().split(/\s+/);
      return toks.some(t => queryWordSet.has(t));
    };
    if(item)for(const k of item.kwSingle)if(matchesQuery(k))pushKw(k);
    for(const a of alias)if(matchesQuery(a))pushKw(a);
  }
  if(item)for(const k of item.kwSingle.slice(0, 5))pushKw(k);
  for(const a of alias.slice(0, 6))if(!a.includes(' '))pushKw(a);
  const text = item
    ? (kwList.length ? `${item.name}: ${kwList.slice(0, 6).join(', ')}` : item.name)
    : (kwList.length ? `${emoji}: ${kwList.slice(0, 5).join(', ')}` : emoji);
  candidates.set(emoji, {
    text:text.slice(0, 140),
    tokens:new Set([...(item?.tokens || []), ...(item?.kwTokens || []), ...alias].flatMap(w=>String(w).toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean)),
    lexical:Boolean(lexical),
    lexScore:Number(lexScore) || 0,
    item:item || null
  });
}

// Multi-word candidate harvester across the FULL habit name: collects strong
// phrase matches plus the best alias + catalog candidates for EVERY content
// word on a unified IDF scale (applying syntactic verb-object weighting and
// unmentioned-qualifier pruning so homonym leading verbs and compound traps do
// not crowd out the real concepts).
function _needleEmojiLexicalCandidates(name){
  const candidates = new Map();
  const content = _emojiContentWords(name);
  const queryWordSet = new Set(content.flatMap(cf => cf.forms));
  const lex = emojiLexicalMatch(name);
  if(lex)_needleEmojiAddCandidate(candidates, lex.emoji, true, lex.weak ? 24 : 32, queryWordSet);
  const index = emojiConceptIndex();
  if(!index)return candidates;
  const {lower} = _nameWords(name);

  // 1. Multi-word alias phrases anywhere in the habit name.
  for(const entry of EMOJI_MAP){
    for(const kw of entry.words){
      const k = kw.toLowerCase();
      if(k.includes(' ') && lower.includes(k)){
        _needleEmojiAddCandidate(candidates, entry.emoji, true, 24 + k.length * 0.35, queryWordSet);
      }
    }
  }

  // 2. Per-word top alias + top catalog concepts across the whole habit name.
  const perWordPool = [];
  for(const cf of content){
    const roleMult = _emojiWordRoleScale(cf, content);
    const wIdf = _emojiIdf(index, cf.forms.find(f => index.idf.has(f)) || cf.w);

    let bestAlias = null;
    for(const entry of EMOJI_MAP){
      for(const kw of entry.words){
        const k = kw.toLowerCase();
        if(k.includes(' '))continue;
        if(_keywordHitsWord(cf.w, k)){
          const sc = (k === cf.w ? 3.5 : 2.8) * wIdf * roleMult;
          if(!bestAlias || sc > bestAlias.sc)bestAlias = {emoji:entry.emoji, sc};
        }
      }
    }
    if(bestAlias)perWordPool.push({emoji:bestAlias.emoji, sc:bestAlias.sc, solid:roleMult >= 0.65});

    const catHits = [];
    for(const item of index.items){
      if(item.flag || item.symbolButton)continue;
      const rel = _emojiItemWordRelation(cf, item);
      if(!rel)continue;
      // Skip multi-word compound traps matched only by a demoted verb
      // ("water buffalo", "bus stop", "water closet", "takeout box", "shooting star").
      if(roleMult < 0.8 && item.tokens.length >= 2 && !item.tokens.every(t => _EMOJI_NAME_WRAPPERS.has(t) || content.some(c => c.w === t)))continue;
      const kwNorm = 1 / Math.sqrt(Math.max(5, item.kwSingle.length) / 5);
      let sc = rel.tier * wIdf * (rel.fromKw ? kwNorm : 1.0);
      if(!rel.fromKw){
        const matchedToks = new Set(item.tokens.filter(t => cf.forms.includes(t) || t.startsWith(cf.w)));
        const {extra:extraQuals, missedHead} = _emojiExtraNameQualifiers(item.tokens, matchedToks, item.symbolButton);
        if(extraQuals > 0)sc *= Math.pow(missedHead ? 0.68 : 0.76, Math.min(extraQuals, 3));
      }
      sc -= (rel.fromKw ? 0.2 : 0.5) * Math.max(0, item.tokens.length - 1);
      if(item.isSymbol)sc *= 0.8;
      catHits.push({emoji:item.emoji, sc:sc * roleMult, solid:rel.tier >= 2.6 && roleMult >= 0.65});
    }
    catHits.sort((a,b)=>b.sc - a.sc);
    for(const h of catHits.slice(0, 3))perWordPool.push(h);
  }

  perWordPool.sort((a,b)=>b.sc - a.sc);
  for(const hit of perWordPool){
    if(candidates.size >= NEEDLE_EMOJI_LEXICAL_CANDIDATES)break;
    _needleEmojiAddCandidate(candidates, hit.emoji, hit.solid, hit.sc, queryWordSet);
  }
  return candidates;
}

// Two candidates name the same concept when they share a significant word
// ("baguette bread" vs "bread"): a near-tie between them is not ambiguity.
function _needleEmojiSameConcept(a, b){
  if(!a || !b)return a === b;
  for(const t of a.tokens)if(t.length >= 4 && b.tokens.has(t))return true;
  return false;
}

// Calibration gate for rankFields. Centered cosine scores (PWA WASM) sit in
// [-0.3, 0.7] with gibberish <= 0.18; raw cosine scores (stubs / native) use
// the original 0.30 / 0.45 / 0.08 floors.
function _needleEmojiAccept(ranked, candidates, opts = {}){
  const rows = (Array.isArray(ranked) ? ranked : [])
    .filter(r => r && candidates.has(r.id) && Number.isFinite(r.score))
    .sort((a,b)=>b.score - a.score);
  if(!rows.length)return null;
  const centered = Boolean(opts.centered);
  const minLex = centered ? NEEDLE_EMOJI_CENTERED_MIN_LEXICAL : NEEDLE_EMOJI_MIN_LEXICAL_SCORE;
  const minSem = centered ? NEEDLE_EMOJI_CENTERED_MIN_SEMANTIC : NEEDLE_EMOJI_MIN_SEMANTIC_SCORE;
  const minMargin = centered ? NEEDLE_EMOJI_CENTERED_MIN_MARGIN : NEEDLE_EMOJI_MIN_MARGIN;
  const top = rows[0];
  const info = candidates.get(top.id);
  const rival = rows.slice(1).find(r => !_needleEmojiSameConcept(info, candidates.get(r.id)));
  const margin = rival ? top.score - rival.score : 1;
  const ok = info.lexical ? top.score >= minLex
    : top.score >= minSem && margin >= minMargin;
  if(!ok)return null;
  return {emoji:top.id, score:top.score, margin, lexical:info.lexical,
    suggestions:[...new Set(rows.map(r=>r.id))].slice(0,3)};
}

// Build a clean snake_case tool name from a catalog item's official Unicode name.
function _needleEmojiToolName(emoji, info, used){
  const raw = info?.item?.name || String(info?.text || '').split(':')[0] || 'icon';
  let base = raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 26) || 'icon';
  if(/^[0-9]/.test(base))base = 'icon_' + base;
  let name = base, n = 2;
  while(used.has(name))name = `${base}_${n++}`;
  used.add(name);
  return name;
}

// Stage 3: Needle 3 neural cross-attention (`focus`) over ONLY the top 4-5
// distinct-concept candidates + explicit `no_match` abstention. Empirical tests
// on real `needle3.cact` show 2-5 focused tools is Needle 3's sweet spot for
// full-sentence disambiguation and clean gibberish abstention.
async function _needleEmojiFocusSelect(trimmed, shortlist, candidates, focusFn, baselineLex, opts = {}){
  if(!focusFn || shortlist.length < 2)return null;
  const used = new Set(['no_match']);
  const toolToEmoji = new Map();
  const tools = shortlist.slice(0, NEEDLE_EMOJI_FOCUS_SHORTLIST).map(emoji => {
    const info = candidates.get(emoji);
    const name = _needleEmojiToolName(emoji, info, used);
    toolToEmoji.set(name, emoji);
    return {
      name,
      description:info?.text || emoji,
      parameters:{type:'object', properties:{}}
    };
  });
  tools.push({
    name:'no_match',
    description:'None of these icons match the habit or task title, or the title is gibberish.',
    parameters:{type:'object', properties:{}}
  });
  const raw = await focusFn({
    system:'Choose the single icon tool that best matches the entire habit or task title. Call no_match if none clearly fits.',
    tools,
    request:`Choose the best icon for: ${trimmed}`,
    maxNewTokens:48
  });
  const calls = [...(raw?.function_calls || []), ...(raw?.suppressed_calls || [])];
  const pickedName = calls[0]?.name || '';
  const conf = Number.isFinite(raw?.confidence) ? Number(raw.confidence) : null;
  if(!pickedName || pickedName === 'no_match')return {abstained:true, confidence:conf};
  const emoji = toolToEmoji.get(pickedName);
  if(!emoji)return null;
  const info = candidates.get(emoji);
  const overridesLex = Boolean(baselineLex && baselineLex.emoji && baselineLex.emoji !== emoji);
  const minConf = overridesLex ? NEEDLE_EMOJI_FOCUS_OVERRIDE_CONF : NEEDLE_EMOJI_FOCUS_MIN_CONF;
  if(conf !== null && conf < minConf)return null;
  return {
    emoji,
    confidence:conf,
    lexical:Boolean(info?.lexical),
    abstained:false
  };
}

// Memoized until the Needle state event fires (download/remove). Reading the
// answer never fetches weights.
async function _needleEmojiAvailable(){
  if(typeof window !== 'undefined' && (typeof window._needleEmojiRankOverride === 'function' || typeof window._needleEmojiFocusOverride === 'function'))return true;
  if(_needleEmojiReady !== null)return _needleEmojiReady;
  if(typeof assistantNeedleHasDownload !== 'function')return false;
  try{ _needleEmojiReady = Boolean(await assistantNeedleHasDownload()); }
  catch(_){ _needleEmojiReady = false; }
  return _needleEmojiReady;
}

// Build complementary query views for Stage-2 embedding ranking (<= 2 queries,
// well within the <= 13 bound): always the full habit name, plus a concrete-
// topic view when the title wraps a concrete object in filler/leading verbs.
function _needleEmojiQueries(trimmed){
  const queries = [trimmed];
  const content = _emojiContentWords(trimmed);
  const focused = _emojiCoreTopicWords(content).map(c => c.w).join(' ');
  if(focused && focused.toLowerCase() !== trimmed.toLowerCase() && focused.length >= 3){
    queries.push(focused);
  }
  return queries;
}

// PURE-ish (async): full-habit semantic selection using Needle 3 embeddings
// (`rankFields`, mean-centered on PWA) + Needle 3 neural cross-attention
// (`focus` over the top 4-5 distinct candidates + `no_match`), or null when
// Needle is absent, the name is gibberish, or no candidate clears calibration.
// Results are cached per name; rejected rankings are not.
async function suggestEmojiWithNeedle(name, opts = {}){
  const trimmed = String(name || '').trim();
  if(!trimmed || _needleEmojiIsGibberish(trimmed))return null;
  const cacheKey = trimmed.toLowerCase();
  if(!opts.skipCache && _needleEmojiCache.has(cacheKey))return _needleEmojiCache.get(cacheKey);
  const rankOverride = typeof opts.rank === 'function' ? opts.rank
    : (typeof window !== 'undefined' && typeof window._needleEmojiRankOverride === 'function' ? window._needleEmojiRankOverride : null);
  const focusOverride = typeof opts.focus === 'function' ? opts.focus
    : (typeof window !== 'undefined' && typeof window._needleEmojiFocusOverride === 'function' ? window._needleEmojiFocusOverride : null);
  if(!rankOverride && !focusOverride && !(await _needleEmojiAvailable()))return null;
  // The app's own Unicode catalog (never the model); lexical recall needs it.
  await ensureEmojiCatalog();
  const runRank = rankOverride || (payload=>assistantNeedleFocusRequest(payload,'rankFields'));
  // Only invoke real worker/native `focus` when not running under a rank-only test stub.
  const runFocus = focusOverride || (rankOverride ? null : (payload=>assistantNeedleFocusRequest(payload,'focus')));
  try{
    const baselineLex = emojiLexicalMatch(trimmed);
    const candidates = _needleEmojiLexicalCandidates(trimmed);
    const index = emojiConceptIndex();
    const content = _emojiContentWords(trimmed);
    const hasUnmatchedWord = Boolean(index && content.some(cf =>
      !_MODIFIER_WORDS.has(cf.w)
      && !cf.forms.some(f => index.formSet.has(f) || _EMOJI_ALIAS_WORD_SET.has(f))
    ));
    // Run the 79-cluster catalog sweep ONLY when the title has a vocabulary-free
    // word ("sourdough", "monstera", "glimmer", "origami") or zero lexical hits —
    // never pollute a fully-understood multi-word habit with unrelated clusters.
    const clusters = (candidates.size === 0 || hasUnmatchedWord) ? emojiConceptClusters() : [];
    if(clusters.length){
      const clusterRes = await runRank({
        fields:clusters.slice(0, NEEDLE_EMOJI_MAX_FIELDS).map(c=>({id:c.id, text:c.text})),
        queries:[trimmed],
        center:true,
        topK:4
      });
      for(const row of (clusterRes?.rankings?.[0] || [])){
        const cluster = row && clusters.find(c=>c.id === row.id);
        if(!cluster)continue;
        for(const item of cluster.rows)_needleEmojiAddCandidate(candidates, item.emoji, false, 0);
        if(candidates.size >= NEEDLE_EMOJI_MAX_FIELDS)break;
      }
    }
    if(!candidates.size)return null;
    const fields = [...candidates].slice(0, NEEDLE_EMOJI_MAX_FIELDS).map(([id, info])=>({id, text:info.text}));
    const queries = _needleEmojiQueries(trimmed);
    const emojiRes = await runRank({fields, queries, center:true, topK:8});
    // Combine full-habit query (primary 0.72) with focused-topic query (0.28) when present.
    const primaryRows = Array.isArray(emojiRes?.rankings?.[0]) ? emojiRes.rankings[0] : [];
    const secondaryRows = queries.length > 1 && Array.isArray(emojiRes?.rankings?.[1]) ? emojiRes.rankings[1] : [];
    let mergedRanked = primaryRows;
    if(secondaryRows.length){
      const scoreMap = new Map();
      for(const r of primaryRows)if(r && Number.isFinite(r.score))scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score * 0.72);
      for(const r of secondaryRows)if(r && Number.isFinite(r.score))scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score * 0.28);
      mergedRanked = [...scoreMap.entries()].map(([id, score])=>({id, score})).sort((a,b)=>b.score - a.score);
    }
    const acceptedRank = _needleEmojiAccept(mergedRanked, candidates, {centered:Boolean(emojiRes?.centered)});

    // Build a clean 4-5 item distinct-concept shortlist for Stage-3 Needle `focus`
    // cross-attention: always lead with the lexical winner when present so
    // valid verbs ("bake focaccia" -> 🍳, "stretch hamstrings" -> 🤸) are never
    // displaced by noisy cluster hubs, followed by top lexical and embedding picks.
    const shortlist = [];
    const pushShortlist = emoji => {
      if(!emoji || !candidates.has(emoji) || shortlist.includes(emoji) || shortlist.length >= NEEDLE_EMOJI_FOCUS_SHORTLIST)return;
      const info = candidates.get(emoji);
      if(shortlist.length >= 3 && shortlist.some(e => _needleEmojiSameConcept(info, candidates.get(e))))return;
      shortlist.push(emoji);
    };
    const lexSorted = [...candidates.entries()].filter(([,info])=>info.lexScore > 0).sort((a,b)=>b[1].lexScore - a[1].lexScore);
    if(baselineLex)pushShortlist(baselineLex.emoji);
    for(const [emoji] of lexSorted.slice(0, 3))pushShortlist(emoji);
    for(const r of mergedRanked.slice(0, 4))pushShortlist(r.id);
    for(const [emoji] of lexSorted.slice(3))pushShortlist(emoji);

    let chosen = acceptedRank;
    let via = 'rankFields';
    if(runFocus && shortlist.length >= 2){
      try{
        const focused = await _needleEmojiFocusSelect(trimmed, shortlist, candidates, runFocus, baselineLex);
        if(focused?.abstained){
          // Explicit neural abstention: reject uncorroborated guesses (e.g. gibberish).
          if(!acceptedRank || !acceptedRank.lexical)chosen = null;
        }else if(focused?.emoji){
          // Guard against cluster hub hallucinations (e.g. 🌶️/🍏/🕳️/🩹): a non-lexical
          // cluster pick overriding an existing lexical match must also clear
          // Stage-2 embedding calibration; with no lexical match at all, a pure
          // non-lexical pick needs strong focus confidence (>= 0.32).
          const uncalibratedCluster = !focused.lexical && (!acceptedRank || acceptedRank.emoji !== focused.emoji);
          const blockedClusterOverride = Boolean(baselineLex && baselineLex.emoji !== focused.emoji && uncalibratedCluster);
          const weakNonLexical = Boolean(!baselineLex && !focused.lexical && focused.confidence !== null && focused.confidence < 0.32);
          if(blockedClusterOverride || weakNonLexical){
            if(baselineLex && chosen && chosen.emoji !== baselineLex.emoji)chosen = null;
            else if(!baselineLex && chosen && !chosen.lexical)chosen = null;
          }else{
            const sug = [focused.emoji, ...shortlist.filter(e => e !== focused.emoji)].slice(0, 3);
            chosen = {
              emoji:focused.emoji,
              score:acceptedRank?.score ?? (focused.confidence ?? 0.5),
              margin:acceptedRank?.margin ?? 1,
              confidence:focused.confidence,
              lexical:focused.lexical,
              suggestions:sug
            };
            via = 'focus';
          }
        }else if(chosen && ((baselineLex && chosen.emoji !== baselineLex.emoji) || (!baselineLex && !chosen.lexical))){
          // Focus cross-attended over the full habit name and did not endorse
          // overriding the lexical pick (or endorsing a blind OOV cluster hub
          // like 🌶️/🕳️/🩹) — keep the lexical pick or cleanly abstain.
          chosen = null;
        }
      }catch(_){
        // Keep Stage-2 rankFields decision if focus errors out.
      }
    }
    if(!chosen)return null;
    const result = {
      emoji:chosen.emoji,
      score:chosen.score,
      margin:chosen.margin,
      confidence:chosen.confidence ?? null,
      suggestions:chosen.suggestions,
      source:'needle',
      via,
      lexical:chosen.lexical
    };
    if(_needleEmojiCache.size >= NEEDLE_EMOJI_CACHE_MAX)_needleEmojiCache.clear();
    _needleEmojiCache.set(cacheKey, result);
    return result;
  }catch(_){
    return null;
  }
}

// What the tile currently shows and for which name. A name that merely grows
// or shrinks ("gl" -> "glitter" -> "glitte") keeps its fallback instead of
// rehashing a new one on every keystroke.
const _autoEmojiState = new Map();   // emojiId -> {emoji, name, kind}

function _autoEmojiStateCovers(emojiId, name){
  const state = _autoEmojiState.get(emojiId);
  if(!state || !state.emoji)return null;
  return name.startsWith(state.name) || state.name.startsWith(name) ? state : null;
}

// HANDLER: as the name changes, fill the emoji tile from the lexical tiers
// instantly and deterministically. Unmatched or multi-concept full habit names
// go to Needle 3 (if already downloaded) in the background; a stale icon from
// a different name is blanked rather than left to jump. Manual edits, sequence
// changes and a renamed-away snapshot all cancel the async pass. Calling again
// on Save (`immediate: true`) preserves an already-settled Needle pick instead
// of clobbering it back to a weak lexical match.
function applyAutoEmojiFor({nameId, emojiId, userEdited, skipIfHadEmoji, immediate, after}){
  if(userEdited)return;
  if(skipIfHadEmoji)return;
  const nameInput = document.getElementById(nameId);
  const emojiInput = document.getElementById(emojiId);
  if(!nameInput || !emojiInput)return;
  const name = nameInput.value;
  const isAdd = nameId === 'ting-message';
  const snapshot = name.trim();
  const existing = _autoEmojiState.get(emojiId);
  // Preserve an already-settled Needle or final lexical pick for the exact
  // same habit name (e.g. when Save invokes applyAutoEmoji synchronously).
  if(snapshot && existing && existing.name === snapshot && emojiInput.value.trim() === existing.emoji
    && (existing.kind === 'needle' || existing.kind === 'lexical-final')){
    return;
  }
  const seq = isAdd ? ++_needleEmojiSeq : ++_detailNeedleEmojiSeq;
  const setEmoji = emoji => {
    if(!emoji)return;
    emojiInput.value = emoji;
    if(isAdd){
      selectAddEmojiColor(pickUniqueColor(emoji));
    }else{
      if(typeof after === 'function')after();
      updateEmojiPreview();
    }
  };
  const remember = (emoji, kind) => {
    if(emoji)_autoEmojiState.set(emojiId, {emoji, name:snapshot, kind});
    else _autoEmojiState.delete(emojiId);
  };
  if(isAdd && !snapshot){
    _needleEmojiSuggestions.delete(emojiId);
    remember('', 'none');
    emojiInput.value = '';
    selectAddEmojiColor('');
    return;
  }
  const lexical = snapshot ? emojiLexicalMatch(snapshot) : null;
  const held = _autoEmojiStateCovers(emojiId, snapshot);
  // A generic for an unmatched name; reuses the held fallback while the name
  // only grew, so the tile never cycles through hash generics mid-word.
  const fallback = () => {
    const emoji = held && held.kind !== 'lexical' && held.kind !== 'lexical-final' ? held.emoji : pickGenericEmoji(snapshot);
    setEmoji(emoji);
    remember(emoji, 'generic');
  };
  if(lexical){
    setEmoji(lexical.emoji);
    remember(lexical.emoji, lexical.weak ? 'lexical' : 'lexical-final');
    _needleEmojiSuggestions.delete(emojiId);
    if(!lexical.weak)return;
  }else if(immediate && isAdd && !emojiInput.value.trim()){
    // Save pressed while an unmatched name was still waiting on async Needle.
    fallback();
    return;
  }else if(isAdd && !held && emojiInput.value){
    // Nothing matches and the tile shows an icon chosen for a different name.
    emojiInput.value = '';
    selectAddEmojiColor('');
    remember('', 'none');
  }
  if(!snapshot || immediate)return;
  const stale = () => (isAdd ? _needleEmojiSeq : _detailNeedleEmojiSeq) !== seq
    || (isAdd ? _emojiUserEdited : _detailEmojiUserEdited)
    || (!isAdd && Boolean(_detailEmojiAtOpen))
    || nameInput.value.trim() !== snapshot;
  void (async()=>{
    let curLexical = lexical;
    if(!_emojiCatalogRows){
      await ensureEmojiCatalog();
      if(stale())return;
      const loaded = emojiLexicalMatch(snapshot);
      if(loaded){
        curLexical = loaded;
        setEmoji(loaded.emoji);
        remember(loaded.emoji, loaded.weak ? 'lexical' : 'lexical-final');
        if(!loaded.weak)return;
      }
    }
    const available = await _needleEmojiAvailable();
    if(stale())return;
    if(!available){
      if(isAdd && !curLexical && (!held || held.kind === 'lexical' || held.kind === 'lexical-final'))fallback();
      return;
    }
    const result = await suggestEmojiWithNeedle(snapshot);
    if(stale())return;
    if(result?.emoji){
      setEmoji(result.emoji);
      remember(result.emoji, 'needle');
      _needleEmojiSuggestions.set(emojiId, result.suggestions || [result.emoji]);
      const picker = _emojiPickers.get(emojiId);
      if(picker && !picker.search?.value.trim())refreshEmojiPicker(picker);
    }else if(isAdd && !curLexical && (!held || held.kind === 'lexical' || held.kind === 'lexical-final')){
      fallback();
    }
  })();
}
function applyAutoEmoji(opts = {}){
  applyAutoEmojiFor({nameId:'ting-message', emojiId:'ting-emoji', userEdited:_emojiUserEdited, immediate:Boolean(opts?.immediate)});
}

function applyDetailAutoEmoji(){
  applyAutoEmojiFor({
    nameId:'detail-habit-message',
    emojiId:'detail-emoji',
    userEdited:_detailEmojiUserEdited,
    skipIfHadEmoji:_detailEmojiAtOpen,
    after(){
      syncGenericEmojiRows();
      if(typeof setDetailDirty === 'function')setDetailDirty();
    }
  });
}

function setupEmojiSuggestion(){
  const nameInput = document.getElementById('ting-message');
  const emojiInput = document.getElementById('ting-emoji');
  const preview = document.getElementById('ting-emoji-preview');
  const editArea = document.getElementById('ting-emoji-edit');
  const typeSeg = document.getElementById('type-seg');
  if(nameInput){
    nameInput.addEventListener('input',()=>{
      // The general-English tier reads the Unicode catalog; fetch it once on
      // first typing (service-worker precached) so the lexical match is
      // available before the debounce fires.
      void ensureEmojiCatalog();
      clearTimeout(_suggestTimer);
      _suggestTimer = setTimeout(applyAutoEmoji,300);
    });
  }
  if(emojiInput){
    emojiInput.addEventListener('input',()=>{
      _emojiUserEdited = true;
      if(!emojiInput.value.trim())selectAddEmojiColor('');
      updateEmojiPreview();
    });
  }
  // the tile is the single emoji affordance — tap it to toggle the editor
  if(preview){
    preview.addEventListener('click',()=>{
      if(editArea && !editArea.hidden){
        editArea.hidden = true;
        preview.setAttribute('aria-expanded','false');
        return;
      }
      if(editArea)editArea.hidden = false;
      preview.setAttribute('aria-expanded','true');
      openEmojiPicker('ting-emoji');
    });
  }
  // The detail disclosure owns visibility; the preview opens that section.
  const detailPreview = document.getElementById('detail-emoji-preview');
  if(detailPreview){
    detailPreview.addEventListener('click',()=>{
      openDetailEmojiEditor({scroll:false});
    });
  }
  setupDetailMarkMenu();
  setupDetailNameEdit();
  // Compact pickers start with common emoji and load the catalog on demand.
  renderGenericEmojiRow('ting-generic-emoji','ting-emoji');
  renderGenericEmojiRow('detail-generic-emoji','detail-emoji');
  document.getElementById('detail-appearance-disclosure')?.addEventListener('toggle',event=>{
    if(event.target.open)void ensureEmojiCatalog();
  });
  // detail sheet: suggest on rename only while the emoji field is empty
  const detailName = document.getElementById('detail-habit-message');
  const detailEmoji = document.getElementById('detail-emoji');
  if(detailName){
    detailName.addEventListener('input',()=>{
      void ensureEmojiCatalog();
      clearTimeout(_detailSuggestTimer);
      _detailSuggestTimer = setTimeout(applyDetailAutoEmoji,300);
    });
  }
  if(detailEmoji){
    detailEmoji.addEventListener('input',()=>{
      _detailEmojiUserEdited = true;
      syncGenericEmojiRows();
    });
  }
  updateEmojiPreview();
}

function setDetailMarkMenuOpen(open){
  const menu = document.getElementById('detail-mark-menu');
  const mark = document.getElementById('detail-mark');
  if(!menu || !mark)return;
  menu.hidden = !open;
  mark.setAttribute('aria-expanded', open ? 'true' : 'false');
}

let detailEditorFocusTimer = null;
function detailEditorFocusPending(){return detailEditorFocusTimer !== null;}
function cancelDetailEditorFocus(){
  clearTimeout(detailEditorFocusTimer);
  detailEditorFocusTimer = null;
}
function openDetailEmojiEditor(opts){
  cancelDetailEditorFocus();
  setDetailMarkMenuOpen(false);
  if(opts?.scroll !== false && typeof scrollDetailToNav === 'function'){
    // The editor owns the following focus/reveal; keep its geometry settled.
    scrollDetailToNav('identity', 'auto');
  }
  const disclosure = document.getElementById('detail-appearance-disclosure');
  if(disclosure)disclosure.open = true;
  const reveal = ()=>{
    // The reveal lands 280ms after the editor opens; a user typing in that
    // window must not have their search wiped by the deferred picker reset.
    const picker = _emojiPickers.get('detail-emoji');
    if(picker && picker.search.value.trim())return;
    openEmojiPicker('detail-emoji');
  };
  detailEditorFocusTimer = setTimeout(()=>{detailEditorFocusTimer = null;reveal();},opts?.scroll === false ? 0 : 280);
}

function openDetailNameEditor(opts){
  cancelDetailEditorFocus();
  setDetailMarkMenuOpen(false);
  const wrap = document.getElementById('detail-sheet');
  if(wrap && typeof isSheetEntering === 'function' && isSheetEntering('detail-sheet')){
    if(typeof cancelSheetEntry === 'function')cancelSheetEntry(wrap);
  }
  if(typeof ensureDetailHydrated === 'function')ensureDetailHydrated('all');
  if(opts?.scroll !== false && typeof scrollDetailToNav === 'function'){
    scrollDetailToNav('identity', 'auto');
  }
  const disclosure = document.getElementById('detail-name-disclosure');
  if(disclosure)disclosure.open = true;
  const el = document.getElementById('detail-habit-message');
  if(el){
    el.focus({preventScroll:true});
    const page = el.closest('.detail-page');
    const scroller = page && typeof detailIsSingleView === 'function' && detailIsSingleView()
      ? page.closest('.detail-minimal-settings') || page : page;
    if(scroller){
      const rect = el.getBoundingClientRect(), bounds = scroller.getBoundingClientRect();
      scroller.scrollTo({top:Math.max(0,scroller.scrollTop + rect.top - bounds.top - 16),behavior:'instant'});
    }
  }
}

function setupDetailNameEdit(){
  const name = document.getElementById('detail-name');
  if(!name || name._nameEditBound)return;
  name._nameEditBound = true;
  name.addEventListener('click',e=>{
    e.stopPropagation();
    if(detailIdx === null)return;
    openDetailNameEditor();
  });
}

function setupDetailMarkMenu(){
  const mark = document.getElementById('detail-mark');
  const menu = document.getElementById('detail-mark-menu');
  const logBtn = document.getElementById('detail-mark-log');
  const editBtn = document.getElementById('detail-mark-edit-emoji');
  if(!mark || !menu)return;
  mark.setAttribute('aria-haspopup','menu');
  mark.setAttribute('aria-controls','detail-mark-menu');
  mark.setAttribute('aria-expanded','false');
  mark.addEventListener('click',e=>{
    e.stopPropagation();
    if(detailIdx === null)return;
    const h = typeof load === 'function' ? load()[detailIdx] : null;
    if(isEventItem(h)){openDetailEmojiEditor();return;}
    if(logBtn)logBtn.textContent = h && h.type === 'task' ? 'complete' : 'log an entry';
    setDetailMarkMenuOpen(menu.hidden);
  });
  if(logBtn){
    logBtn.addEventListener('click',e=>{
      e.stopPropagation();
      setDetailMarkMenuOpen(false);
      if(detailIdx === null || typeof requestLogTing !== 'function')return;
      const idx = detailIdx;
      requestLogTing(idx,()=>{
        if(typeof openDetail === 'function')openDetail(idx);
        if(typeof render === 'function')render();
      });
    });
  }
  if(editBtn){
    editBtn.addEventListener('click',e=>{
      e.stopPropagation();
      openDetailEmojiEditor();
    });
  }
  document.addEventListener('click',e=>{
    if(menu.hidden)return;
    if(e.target.closest('#detail-mark, #detail-mark-menu'))return;
    setDetailMarkMenuOpen(false);
  }, true);
  document.addEventListener('keydown',e=>{
    if(e.key !== 'Escape' || menu.hidden)return;
    setDetailMarkMenuOpen(false);
  });
}

// Reset per-open detail-sheet emoji state (suggestion + user-edited flag).
(function(){
  const orig = window.openDetail;
  if(typeof orig === 'function'){
    window.openDetail = function(i,opts){
      cancelDetailEditorFocus();
      setDetailMarkMenuOpen(false);
      _detailEmojiUserEdited = false;
      _detailNeedleEmojiSeq += 1;
      _needleEmojiSuggestions.delete('detail-emoji');
      _autoEmojiState.delete('detail-emoji');
      clearTimeout(_detailSuggestTimer);
      const r = orig(i,opts);
      const el = document.getElementById('detail-emoji');
      _detailEmojiAtOpen = el ? el.value.trim() : '';
      const picker = _emojiPickers.get('detail-emoji');
      // Rebuilding the grid on every item switch costs layout passes for a
      // picker that is usually folded away; opening it refreshes anyway.
      const appearanceOpen = Boolean($('detail-appearance-disclosure')?.open);
      if(picker && appearanceOpen){picker.search.value = '';refreshEmojiPicker(picker);}
      if(appearanceOpen)updateEmojiPreview();
      const mark = document.getElementById('detail-mark');
      const list = typeof loadReadonly === 'function' ? loadReadonly() : (typeof load === 'function' ? load() : null);
      const h = list ? list[i] : null;
      if(mark && h){
        mark.setAttribute('aria-label', isEventItem(h) ? `edit icon for ${h.name}` : h.type === 'task'
          ? `complete or edit emoji for ${h.name}`
          : `log or edit emoji for ${h.name}`);
      }
      const nameBtn = document.getElementById('detail-name');
      if(nameBtn && h){
        nameBtn.setAttribute('aria-label', isDeviceCalendarTask(h) ? h.name : h.name ? `edit name ${h.name}` : 'edit name');
      }
      return r;
    };
  }
  const origClose = window.closeDetail;
  if(typeof origClose === 'function'){
    window.closeDetail = function(){
      cancelDetailEditorFocus();
      setDetailMarkMenuOpen(false);
      return origClose();
    };
  }
})();

// HANDLER: reset auto-emoji state when the add sheet is cleared/closed.
function clearEmojiSuggestion(){
  clearTimeout(_suggestTimer);
  clearTimeout(_detailSuggestTimer);
  _needleEmojiSeq += 1;
  _detailNeedleEmojiSeq += 1;
  _needleEmojiSuggestions.delete('ting-emoji');
  _needleEmojiSuggestions.delete('detail-emoji');
  _emojiUserEdited = false;
  _detailEmojiUserEdited = false;
  _detailEmojiAtOpen = '';
  _autoEmojiState.clear();
  const editArea = document.getElementById('ting-emoji-edit');
  if(editArea)editArea.hidden = true;
  document.getElementById('ting-emoji-preview')?.setAttribute('aria-expanded','false');
  updateEmojiPreview();
}

setupEmojiSuggestion();
