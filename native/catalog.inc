// Only return identifiers and public names. Never load or execute bundle code.
static napi_value catalogItem(napi_env env, NSString *name, NSString *identifier) {
  napi_value item, title, bundle;
  napi_get_null(env,&item);
  if (![name isKindOfClass:NSString.class] || !name.length ||
      ![identifier isKindOfClass:NSString.class] || !identifier.length ||
      [identifier isEqual:@"com.mrdulasolutions.astra-dock"]) return item;
  napi_create_object(env,&item);
  napi_create_string_utf8(env,name.UTF8String,NAPI_AUTO_LENGTH,&title);
  napi_create_string_utf8(env,identifier.UTF8String,NAPI_AUTO_LENGTH,&bundle);
  napi_set_named_property(env,item,"name",title);
  napi_set_named_property(env,item,"id",bundle);
  return item;
}
static napi_value bundleInfo(napi_env env,napi_callback_info info) {
  @autoreleasepool {
    size_t argc=1, length=0;
    napi_value arg, none;
    napi_get_null(env,&none);
    char path[4096];
    if(napi_get_cb_info(env,info,&argc,&arg,nullptr,nullptr)!=napi_ok || !argc ||
        napi_get_value_string_utf8(env,arg,path,sizeof(path),&length)!=napi_ok || length>=sizeof(path)-1) return none;
    NSString *app=[NSString stringWithUTF8String:path];
    if (![app.pathExtension.lowercaseString isEqual:@"app"]) return none;
    NSString *file=[app stringByAppendingPathComponent:@"Contents/Info.plist"];
    NSDictionary *attrs=[NSFileManager.defaultManager attributesOfItemAtPath:file error:nil];
    if (![attrs.fileType isEqual:NSFileTypeRegular] || attrs.fileSize>4194304) return none;
    NSDictionary *plist=[NSDictionary dictionaryWithContentsOfFile:file];
    id background=plist[@"LSBackgroundOnly"];
    if ([background respondsToSelector:@selector(boolValue)] && [background boolValue]) return none;
    return catalogItem(env,app.lastPathComponent.stringByDeletingPathExtension,plist[@"CFBundleIdentifier"]);
  }
}
static napi_value runningApps(napi_env env,napi_callback_info) {
  @autoreleasepool {
    napi_value apps;
    napi_create_array(env,&apps);
    uint32_t count=0;
    for(NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications){
      if(app.terminated || app.activationPolicy!=NSApplicationActivationPolicyRegular ||
         !app.localizedName.length || !app.bundleIdentifier.length ||
         [app.bundleIdentifier isEqual:@"com.mrdulasolutions.astra-dock"])continue;
      napi_set_element(env,apps,count++,catalogItem(env,app.localizedName,app.bundleIdentifier));
    }
    return apps;
  }
}
