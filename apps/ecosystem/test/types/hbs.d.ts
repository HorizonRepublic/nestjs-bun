// The package has no types; this is the part the specs use
declare module 'hbs' {
  const hbs: { registerPartial(name: string, template: string): void };

  export default hbs;
}
