export const MAX_RUNTIME_REQUEST_BYTES = 2 * 1024 * 1024;

// Reserve space for the bridge wrapper added after the renderer builds a command.
export const MAX_RUNTIME_COMMAND_ENVELOPE_BYTES = MAX_RUNTIME_REQUEST_BYTES - 1024;
