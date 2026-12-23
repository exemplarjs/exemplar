import { isFunction, type XdmFunction, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';

/** The one function item a dynamic call is made on; XPTY0004 for anything else. */
export function functionOperand(value: XdmValue): XdmFunction {
  const item = value.at(0) as XdmItem;
  if (value.length !== 1 || !isFunction(item))
    return dynamicError(XPathErrorCode.TYPE_MISMATCH, 'A dynamic function call must be made on one function item');
  return item;
}
