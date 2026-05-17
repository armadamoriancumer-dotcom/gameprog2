# Ant Colony RTS Demo

A dependency-free local browser prototype for a 2-player ant colony RTS.

## How to Run

Open `index.html` in a browser. No build step or server is required.

For same-Wi-Fi multiplayer, install dependencies once and run the local server:

```bash
npm install
npm start
```

Then open `http://localhost:3000` on the server laptop. On a second laptop connected to the same Wi-Fi, open `http://SERVER-IP:3000`, replacing `SERVER-IP` with the first laptop's IPv4 address from `ipconfig`.

## How to Play

1. Ready Lobby: both players click Ready before the match timer starts.
2. Resource Gathering: both players spend food to queue worker ants, soldier ants, one queen, or defenses. Workers generate more food over time. Worker, soldier, and queen queues build separately, and each queued ant takes 5 seconds to hatch.
3. Formation Preparation: players have 3 minutes to choose a commander panel, arrange formations, split units into subgroups, and place bought defenses.
4. Battle: ants and queens move or attack only when commanded. The first destroyed anthill loses.

## Controls

- `Pause`: pauses the simulation.
- `Skip Phase`: jumps from gathering to formation, or formation to battle.
- `Restart`: starts a new match.
- `Space`: pause or resume.
- `N`: skip the current timed phase.
- Preparation/Battle left click: select one soldier or queen.
- Preparation/Battle left drag: select multiple soldiers and queens.
- Preparation/Battle click ground: move selected units.
- Preparation formation buttons: form only the selected subgroup; if nothing is selected, form the whole army.
- Battle click enemy ant, defense, or anthill: selected units move to it and attack.
- Battle nearby enemies: soldiers and queens auto-attack when enemies get very close.
- Preparation/Battle right click: move or attack with selected units.

## Demo Notes

- Resource gathering is set to 5 minutes.
- Formation preparation is set to 3 minutes.
- Battle has no timer.
- The match starts only after both players click Ready.
- Player panels change by phase, showing only the controls needed for the current phase.
- Same-Wi-Fi multiplayer uses Socket.io. Player 1 is the host/referee, and Player 2 sends commands through the local server.
- In multiplayer, each player only sees controls for their assigned side. Names can be changed in the lobby before clicking Ready.
- Each player can buy one queen for 500 food.
- Defenses cost 80 food each and are capped at 4 per player.
- This is local 2-player hotseat style, ready to be expanded later with networking.
