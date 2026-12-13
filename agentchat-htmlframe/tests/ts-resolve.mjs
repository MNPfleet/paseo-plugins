// Test-only resolver: lets Node import the plugin's extensionless TS specifiers.
// The plugin source itself is unchanged and stays idiomatic for Paseo's bundler.
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".")) {
      for (const extension of [".ts", ".tsx"]) {
        try {
          return await nextResolve(specifier + extension, context);
        } catch {
          // try the next candidate
        }
      }
    }
    throw error;
  }
}
