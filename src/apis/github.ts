
export interface Contributor {
  login: string;
  htmlUrl: string;
  avatar: string;
}

const repoSlug = "bnqzzdf/splayer-atom";

export const getContributors = async (): Promise<Contributor[]> => {
  const res = await fetch(
    `https://api.github.com/repos/${repoSlug}/contributors?per_page=100&anon=true`,
  );
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data
    .filter((item) => item.type !== "Bot" && item.login !== "type-bot")
    .map((item) => ({
      login: item.login ?? item.name ?? "anonymous",
      htmlUrl: item.html_url ?? "",
      avatar: item.avatar_url ?? "",
    }));
};
