const users = new Map([['tom', await Bun.password.hash('purr-purr-purr')]]);
const nobody = await Bun.password.hash(crypto.randomUUID());

// Also checks a password for an unknown name: the time must not tell who exists
export const isUser = async (
  name: string,
  password: string,
): Promise<boolean> => {
  const isRight = await Bun.password.verify(password, users.get(name) ?? nobody);

  return isRight && users.has(name);
};
