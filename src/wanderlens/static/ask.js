"use strict";
// Ask WanderLens: answers about the app from a written list, with a button that takes you there.
// No AI and nothing sent anywhere, so it cannot invent an answer.

const goTo = (view, id) => () => { $("sheet")?.remove(); show(view); if (id) $(id)?.click(); };

// words people use · question · answer · where to go
const ANSWERS = [
  ["home work gym address save set change", "How do I set my home?", "On Today, tap Home, Work or Gym. Type the address or name. Tap Change under it to move it.", "Open Today", goTo("today")],
  ["plan trip itinerary create make days places", "How do I plan a trip?", "On Create, pick places you like or paste a list, add your hotel, choose your first day, then make the plan.", "Start a trip", goTo("new")],
  ["pdf upload itinerary itenary document file import", "Can I upload my itinerary?", "Yes. On Create, tap Upload your itinerary (PDF). Check each place it found, then it lays out your days.", "Open Create", goTo("new")],
  ["saved trips find old plan open lost", "Where are my saved trips?", "They are on the Trips tab. New plans save by themselves.", "Open Trips", goTo("trips")],
  ["backup code new phone restore transfer lost data", "How do I move to a new phone?", "On Trips, tap Backup code and copy it. Paste it on the other phone. Photos and recordings stay behind.", "Open backup code", () => openBackup()],
  ["get there directions route bus train metro subway taxi price cost cheap fare", "How do I get somewhere?", "On Help, type where you want to go. It compares walking, transit and taxi.", "Open Help", goTo("help")],
  ["walk walking navigate turn map arrow camera", "How does walking navigation work?", "Get directions, then tap Walk with me. Keep the screen on: an iPhone stops sharing location when it locks.", "Open Help", goTo("help")],
  ["drive driving car traffic live", "Is there driving navigation or live traffic?", "You can drive with turn-by-turn directions on our map: tap Drive it on our map. There is no live traffic yet. Keep the app open.", "Open Help", goTo("help")],
  ["airport landed flight hotel arrive jfk newark laguardia", "I have just landed. What now?", "On Help, use Just landed for airport to hotel, step by step. New York airports for now.", "Open Help", goTo("help")],
  ["food eat hungry restaurant cafe", "Where can I eat?", "On Today, tap I'm hungry for a place within a ten minute walk.", "Open Today", goTo("today")],
  ["pharmacy toilet bathroom medicine nearby", "Where is a pharmacy or toilet?", "On Help, tap what you need under the nearby buttons.", "Open Help", goTo("help")],
  ["emergency danger police unsafe scared help call pretend fake mom", "How do I get out of an awkward or unsafe moment?", "Get me out of this rings your phone with a pretend call, and can send your location. In real danger call 911 (112 in India).", "Open it", () => openSafety()],
  ["voice record recording caller sound robot ai", "Can the call use a real voice?", "Yes. In Get me out of this, tap Record a real voice and have someone say their lines with pauses.", "Open it", () => openSafety()],
  ["live map moving surroundings where am i around safety track follow", "Can the map follow me as I move?", "Yes. Open Live map on Today. It shows your street, what is close, and a Safety button. Keep the screen on.", "Open live map", () => { $("sheet")?.remove(); liveMap(); }],
  ["lens camera magic point around", "What is Magic Lens?", "Point your phone around you to see what is in each direction and hear about it.", "Open Magic Lens", () => openLens()],
  ["movie video photo memories film", "How do I make a trip movie?", "Open Trip Movie on Today, add your photos, then tap Film my day.", "Open Today", goTo("today", "movie")],
  ["weather rain festival holiday season", "Do plans follow the weather and holidays?", "Yes. Each day shows the forecast and holidays we know of, and rainy days change the order.", "Open Plan", goTo("plan")],
  ["notification alert sound mute quiet", "Will it notify me?", "Pop-ups and sounds work while the app is open. For alerts when it is closed, open your plan in Safari, tap Remind me and add the events to your calendar.", null, null],
  ["privacy data location stored safe secure", "What happens to my data?", "Home, stamps, photos and recordings stay on your phone. Saved trips are kept in our database under a secret key. Your location is only used to work out answers.", null, null],
  ["cost free pay money subscription", "Is it free?", "Yes. WanderLens is free. Transport and tickets cost what they cost.", null, null],
  ["install app home screen iphone icon update", "How do I put it on my home screen?", "In Safari tap Share, then Add to Home Screen. When an update is ready, tap the button that appears.", null, null],
  ["country city india usa where work", "Where does it work?", "The US and India. Some extras, like fares and airport guides, are New York only for now.", null, null],
  ["not working broken error stuck frozen slow loading wrong", "Something is not working", "Check your internet, close the app and open it again. The first opening after a quiet spell can take a minute. Your trip stays saved.", null, null],
  ["search unavailable openstreetmap pin missing found", "A place is not found or has no pin", "The free map search can be busy. Wait a few minutes and try again, try the street address, or use Find it in Google Maps.", null, null],
  ["location gps precise blue dot", "My location is wrong", "Open iPhone Settings, Privacy and Security, Location Services, Safari Websites, and turn on Precise Location. Step outside for a better signal.", null, null],
  ["blank white map tiles", "The map is blank", "Check your internet, zoom out a little, or try another map style.", null, null],
  ["undo change edit move delete add late plan assistant", "How do I change my plan?", "Say or type it here: move dinner to 8 pm, I'm 30 minutes late, add coffee at 10 am tomorrow, delete the museum, rename lunch to brunch, change hotel to an address, change start date to Dec 29, delete my trip, or undo. You can also say open the map, mute, night map, remind me, or mom's number is followed by the number. It asks before changing anything.", null, null],
];

const SMALL = new Set("a an the i my me is it do how can what where when to of in on for and or does with you your there this".split(" "));

function answersTo(question) {
  const words = question.toLowerCase().match(/[a-z]+/g)?.filter((word) => !SMALL.has(word)) ?? [];
  return ANSWERS.map((entry) => {
    const [keys, asked, reply] = entry;
    const strong = keys.split(" "), weak = `${asked} ${reply}`.toLowerCase();
    // a word matches its plurals and endings: "trains", "recording"
    const score = words.reduce((sum, word) => sum + (strong.some((key) => word.startsWith(key) && word.length - key.length < 4) ? 3 : weak.includes(word) ? 1 : 0), 0);
    return { entry, score };
  }).filter((hit) => hit.score > 1).sort((a, b) => b.score - a.score).slice(0, 2).map((hit) => hit.entry);
}

function openAsk() {
  const results = openSheet("Ask WanderLens");
  const talk = el("div", { className: "ask-talk" });
  const input = el("input", { placeholder: "Ask, or say a change", ariaLabel: "Your question", autocomplete: "off" });
  const send = el("button", { textContent: "Ask" });
  const reply = async (question) => {
    if (!question.trim()) return;
    // a change or question about the trip first, then help with the app, then directions
    let done = await helperAnswer(question).catch(() => null);
    const found = done ? [] : answersTo(question);
    if (!done && !found.length) done = await voiceAnswer(question).catch(() => null);
    const cards = found.map(([, asked, text, label, open]) => {
      const card = el("div", { className: "ask-answer" }, el("strong", { textContent: asked }), el("p", { textContent: text }));
      if (open) {
        const action = el("button", { className: "ghost", textContent: label });
        action.onclick = open;
        card.append(action);
      }
      return card;
    });
    if (done) {
      const card = el("div", { className: "ask-answer" }, el("p", { textContent: done.say }));
      for (const [label, run] of done.actions ?? (done.action ? [done.action] : [])) {
        const action = el("button", { className: "ghost", textContent: label });
        action.onclick = () => { $("sheet")?.remove(); run(); };
        card.append(action);
      }
      cards.push(card);
    }
    talk.replaceChildren(el("p", { className: "ask-you", textContent: question }),
      ...(cards.length ? cards : [el("div", { className: "ask-answer" }, el("p", { textContent: "I only know about using WanderLens, and I have no answer for that. Try one of these." }))]));
    input.value = "";
  };
  send.onclick = () => reply(input.value);
  input.onkeydown = (event) => { if (event.key === "Enter") send.click(); };
  const starters = ["What's next?", "I'm 30 minutes late", "Something is not working", ANSWERS[2][1]].map((words) => {
    const chip = el("button", { className: "ghost", textContent: words });
    chip.onclick = () => reply(words);
    return chip;
  });
  results.replaceChildren(talk, el("div", { className: "ask-row" }, input, send), el("div", { className: "ask-chips" }, ...starters));
}

$("ask").onclick = openAsk;
