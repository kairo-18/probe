import type { SignInUser } from '@probe/contract';

const DEFAULT_NAME = 'User ';
/** Also the name of a sign-in that was saved when a project could have only one. */
export const FIRST_USER_NAME = DEFAULT_NAME + 1;

export function findUser(users: SignInUser[], name: string) {
  return users.find((user) => user.name.toLowerCase() === name.toLowerCase());
}

export function nextFreeName(users: SignInUser[]) {
  let number = 1;
  while (findUser(users, DEFAULT_NAME + number)) number++;
  return DEFAULT_NAME + number;
}

/** Throws when one of them is not saved. */
export function findSavedUsers(users: SignInUser[], names: string[]) {
  return names.map((name) => {
    const user = findUser(users, name);
    if (!user) throw Error(`There is no saved sign-in for ${name}. Sign in as ${name} first.`);
    return user;
  });
}
