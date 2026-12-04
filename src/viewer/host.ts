import { licenses } from "./licenses.generated";

export interface HostLicense {
  name: string;
  version: string;
  license: string;
  text: string;
}

export function hostLicenses(): HostLicense[] {
  return licenses;
}
