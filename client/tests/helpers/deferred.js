// Hold an HTTP response until the test has replaced the view or session.
export const deferred = () => Promise.withResolvers();
