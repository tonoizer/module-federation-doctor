export function reply(_args, entry) {
  if (entry.kind !== "create-pr") return undefined;
  return {
    error:
      "pull request create failed: GraphQL: Resource not accessible by personal access token (createPullRequest)",
    code: 1,
  };
}
