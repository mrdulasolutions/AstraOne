static bool permitsApplication(NSString *requested, NSSet *excluded, NSString *bundle,
                               pid_t process, pid_t ownPID, bool regular) {
  return regular && process > 0 && process != ownPID && bundle.length &&
      ![excluded containsObject:bundle] &&
      ([requested isEqual:@"*"] || [requested isEqual:bundle]);
}
