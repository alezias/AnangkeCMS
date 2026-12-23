/**
 * The address on the CMS origin of the page open here: the same path, query and fragment, with the CMS origin's scheme and
 * host. Undefined when either address does not parse, or when the page address is not on an http or https origin that the
 * CMS scheme can replace.
 */
export function cmsAddressOf(
  cmsOrigin: string,
  current: string,
): string | undefined {
  try {
    const cms = new URL(cmsOrigin);
    const address = new URL(current);
    address.protocol = cms.protocol;
    address.host = cms.host;
    // A host without a port leaves the page's own port in place.
    address.port = cms.port;
    return address.protocol === cms.protocol && address.host === cms.host
      ? address.href
      : undefined;
  } catch {
    return undefined;
  }
}
