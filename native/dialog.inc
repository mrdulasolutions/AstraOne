// A modal focus change alone is not evidence. A newly presented sheet must
// belong to the pressed button's window and be identified by that control.
static bool dialogIdentity(NSDictionary *info, NSString *requested, bool linked) {
  if (unsafeNode(info) || [info[@"AXEnabled"] isEqual:@NO])
    return false;
  bool sheet = [info[@"AXRole"] isEqual:@"AXSheet"];
  bool dialog = [info[@"AXRole"] isEqual:@"AXWindow"] &&
      [info[@"AXSubrole"] isEqual:@"AXDialog"] && [info[@"AXModal"] isEqual:@YES];
  return (sheet || dialog) && (linked || labelMatches(stringValue(info[@"AXTitle"]), requested));
}
static NSArray *dialogBaseline(AXUIElementRef app, AXUIElementRef window) {
  NSDictionary *windows = batch(app, @[@"AXWindows"]);
  NSDictionary *parent = batch(window, @[@"AXChildren"]);
  if (![windows[@"AXWindows"] isKindOfClass:NSArray.class] ||
      ![parent[@"AXChildren"] isKindOfClass:NSArray.class])
    return nil;
  return [windows[@"AXWindows"] arrayByAddingObjectsFromArray:parent[@"AXChildren"]];
}
static bool dialogFromPress(id focused, id window, AXUIElementRef button, pid_t pid,
                            NSArray *baseline, NSString *label, CGRect area) {
  if (!baseline || !isElement(focused) || sameNode(focused, window) || [baseline containsObject:focused])
    return false;
  AXUIElementRef dialog = (__bridge AXUIElementRef)focused;
  pid_t owner = 0;
  if (AXUIElementGetPid(dialog, &owner) != kAXErrorSuccess || owner != pid)
    return false;
  AXUIElementSetMessagingTimeout(dialog, .06);
  NSDictionary *info = metadata(dialog);
  CGRect bounds = boundsOf(info);
  if (unsafeNode(info) || CGRectIsNull(bounds) || !within(area, bounds))
    return false;
  // A separate app-level modal requires an explicit link. A same-name sheet
  // must be attached to the original window, not just share its process.
  id links = attribute(button, CFSTR("AXLinkedUIElements"));
  bool linked = [links isKindOfClass:NSArray.class] && [links containsObject:focused];
  if (!linked && !sameNode(window, attribute(dialog, kAXParentAttribute)))
    return false;
  NSDictionary *details = batch(dialog, @[@"AXTitle", @"AXModal"]);
  if (!details) return false;
  NSMutableDictionary *state = [info mutableCopy];
  [state addEntriesFromDictionary:details];
  return dialogIdentity(state, label, linked);
}
