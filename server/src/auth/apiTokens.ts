import { query } from "../db";
import { randomToken, sha256 } from "../crypto";

import type { AuthUser } from "../types";

/**
 * Personal access tokens used by non-browser clients (the Excalidraw MCP
 * server, scripts, CI). A token authenticates as the user that created it, so
 * every existing authorisation rule (board roles, ownership) applies unchanged.
 */
export const TOKEN_PREFIX = "exc_";

const TOKEN_BYTES = 32;

type ApiTokenRow = {
  id: string;
  name: string;
  prefix: string;
  last_used_at: string | null;
  created_at: string;
};

export const createApiToken = async (userId: string, name: string) => {
  const token = `${TOKEN_PREFIX}${randomToken(TOKEN_BYTES)}`;
  const { rows } = await query<ApiTokenRow>(
    `insert into api_tokens (user_id, name, prefix, token_hash)
     values ($1, $2, $3, $4)
     returning id, name, prefix, last_used_at, created_at`,
    [userId, name, token.slice(0, TOKEN_PREFIX.length + 6), sha256(token)],
  );
  return { ...rows[0], token };
};

export const listApiTokens = async (userId: string): Promise<ApiTokenRow[]> => {
  const { rows } = await query<ApiTokenRow>(
    `select id, name, prefix, last_used_at, created_at
     from api_tokens where user_id = $1 order by created_at desc`,
    [userId],
  );
  return rows;
};

export const deleteApiToken = async (userId: string, id: string) => {
  await query("delete from api_tokens where id = $1 and user_id = $2", [
    id,
    userId,
  ]);
};

export const resolveApiToken = async (
  token: string,
): Promise<AuthUser | null> => {
  if (!token.startsWith(TOKEN_PREFIX)) {
    return null;
  }
  const { rows } = await query<{
    id: string;
    email: string;
    display_name: string | null;
    avatar_url: string | null;
    is_owner: boolean;
  }>(
    `update api_tokens set last_used_at = now()
     from users u
     where api_tokens.token_hash = $1 and u.id = api_tokens.user_id
     returning u.id, u.email, u.display_name, u.avatar_url, u.is_owner`,
    [sha256(token)],
  );
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    isOwner: row.is_owner,
  };
};
