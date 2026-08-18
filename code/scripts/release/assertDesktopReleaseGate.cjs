const { assertReleaseGatePassed } = require("./desktopReleaseGateState.cjs");

module.exports = async function assertDesktopReleaseGate(event) {
  assertReleaseGatePassed(event);
};
