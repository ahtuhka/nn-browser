module.exports = async function rejectDesktopDevArtifacts(context) {
  if (Array.isArray(context?.artifactPaths) && context.artifactPaths.length === 0) return [];
  throw new Error("The unsigned development builder configuration may create a directory package only, never an installer or update artifact.");
};
