import { runHappyPath } from "../../src/testing/runHappyPath";

const state = await runHappyPath();
console.log(JSON.stringify({ sessionState: state.sessionState, events: state.events.map((event) => event.type), plannedActions: state.plannedActions }, null, 2));
