/** The path of an address without query and fragment, the only part that logs and traces may carry. */
export function pathWithoutQuery(address: string): string {
  return address.replace(/[?#].*$/s, '');
}
