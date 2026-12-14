import { prisma } from '@/lib/db/prisma';

export type GuildConfigRow = {
  id: string;
  guildId: string;
  adminRoleId: string | null;
  birthdayRoleId: string | null;
  birthdayChannel: string | null;
  birthdayMessage: string | null;
  changeable: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type GuildConfigPatch = Partial<Pick<GuildConfigRow, 'adminRoleId' | 'birthdayRoleId' | 'birthdayChannel' | 'birthdayMessage' | 'changeable'>>;

export async function getGuildConfig(guildId: string): Promise<GuildConfigRow | null> {
  return prisma.guildConfig.findUnique({ where: { guildId } });
}

// Only the keys present on `input` are written on update; absent keys keep their stored value.
export async function upsertGuildConfig(input: GuildConfigPatch & { guildId: string }): Promise<GuildConfigRow> {
  const { guildId, ...rest } = input;
  const patch: GuildConfigPatch = {};
  if (Object.hasOwn(rest, 'adminRoleId')) patch.adminRoleId = rest.adminRoleId ?? null;
  if (Object.hasOwn(rest, 'birthdayRoleId')) patch.birthdayRoleId = rest.birthdayRoleId ?? null;
  if (Object.hasOwn(rest, 'birthdayChannel')) patch.birthdayChannel = rest.birthdayChannel ?? null;
  if (Object.hasOwn(rest, 'birthdayMessage')) patch.birthdayMessage = rest.birthdayMessage ?? null;
  if (Object.hasOwn(rest, 'changeable')) patch.changeable = !!rest.changeable;
  return prisma.guildConfig.upsert({
    where: { guildId },
    update: patch,
    create: { guildId, ...patch },
  });
}

// List guild configs that have a non-null birthdayChannel (eligible for announcements)
export async function listGuildsWithBirthdayChannel(): Promise<GuildConfigRow[]> {
  return prisma.guildConfig.findMany({ where: { birthdayChannel: { not: null } } });
}

// List guild configs that have a non-null birthdayRoleId (eligible for role sync)
export async function listGuildsWithBirthdayRole(): Promise<GuildConfigRow[]> {
  return prisma.guildConfig.findMany({ where: { birthdayRoleId: { not: null } } });
}
