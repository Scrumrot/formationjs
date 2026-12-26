// What a process of this run is told, and by whom: by the run, and never by
// the terminal it was started from.

/**
 * How the names of the settings begin that say who is calling, and who is
 * believed about it. A terminal may have any of them set, for a real provider
 * or a real proxy, and one that was left would reach into the run.
 */
const WHO_IS_CALLING = ["OIDC_", "VITE_OIDC_", "CLIENT_CERT_", "DEV_CLIENT_"];

/**
 * Sets what this process is told, after taking out what the terminal says of
 * the same things: every setting named here, and every one about who is
 * calling. An env file is no way in either. The build reads one, and what a
 * process has been told comes before it.
 */
export const tell = (
  told: Readonly<Record<string, string>>,
  others: readonly string[] = [],
): void => {
  Object.keys(process.env)
    .filter(
      (name) =>
        others.includes(name.toUpperCase()) ||
        WHO_IS_CALLING.some((start) => name.toUpperCase().startsWith(start)),
    )
    .forEach((name) => Reflect.deleteProperty(process.env, name));
  Object.assign(process.env, told);
};
