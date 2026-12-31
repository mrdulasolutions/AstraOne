// Filter *before* any pixels leave ScreenCaptureKit. Passing an empty
// exception list is essential: including a foreign window as an exception
// would explicitly reveal it. Never substitute an unrestricted display.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreImage/CoreImage.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>

#include "sharePolicy.inc"

@interface AstraPrivateStream : NSObject <SCStreamDelegate, SCStreamOutput>
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) CIContext *context;
@property(nonatomic, strong) NSData *latest;
@property(nonatomic, strong) NSArray<NSRunningApplication *> *included;
@property(nonatomic) BOOL ended;
- (void)close;
- (void)start:(CGDirectDisplayID)screen app:(NSString *)requested exclusions:(NSSet *)excluded;
@end

@implementation AstraPrivateStream
- (void)close {
  SCStream *old = nil;
  @synchronized(self) {
    if (_ended) return;
    _ended = YES;
    old = _stream;
    _stream = nil;
    _latest = nil;
  }
  [old stopCaptureWithCompletionHandler:nil];
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
  [self close];
}
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
  @autoreleasepool {
    if (type != SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample)) return;
    NSArray *items = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
    NSNumber *status = items.firstObject[SCStreamFrameInfoStatus];
    if (![status isKindOfClass:NSNumber.class]) return;
    if (status.integerValue == SCFrameStatusIdle || status.integerValue == SCFrameStatusStarted) return;
    CVPixelBufferRef pixel = CMSampleBufferGetImageBuffer(sample);
    if (status.integerValue != SCFrameStatusComplete || !pixel || !CMSampleBufferDataIsReady(sample)) {
      [self close];
      return;
    }
    CIImage *frame = [CIImage imageWithCVPixelBuffer:pixel];
    // Flatten alpha over black, never against screen pixels.
    CIImage *matte = [[CIImage imageWithColor:CIColor.blackColor] imageByCroppingToRect:frame.extent];
    CGColorSpaceRef colors = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    NSData *jpeg = [_context JPEGRepresentationOfImage:[frame imageByCompositingOverImage:matte]
                                            colorSpace:colors options:@{}];
    CGColorSpaceRelease(colors);
    if (!jpeg.length || jpeg.length > 3 * 1024 * 1024) {
      [self close];
      return;
    }
    @synchronized(self) {
      if (!_ended && stream == _stream) _latest = jpeg;
    }
  }
}
- (void)start:(CGDirectDisplayID)screen app:(NSString *)requested exclusions:(NSSet *)excluded {
  [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
      completionHandler:^(SCShareableContent *content, NSError *error) {
    @autoreleasepool {
      @synchronized(self) { if (self.ended) return; }
      SCDisplay *chosen = nil;
      for (SCDisplay *display in content.displays) {
        if (display.displayID == screen) chosen = display;
      }
      if (error || !chosen || !chosen.width || !chosen.height) { [self close]; return; }
      NSMutableArray *apps = [NSMutableArray array], *running = [NSMutableArray array];
      for (SCRunningApplication *candidate in content.applications) {
        NSRunningApplication *process = [NSRunningApplication runningApplicationWithProcessIdentifier:candidate.processID];
        if (!process || process.terminated || ![process.bundleIdentifier isEqual:candidate.bundleIdentifier] ||
            !permitsApplication(requested, excluded, candidate.bundleIdentifier, candidate.processID,
                                getpid(), process.activationPolicy == NSApplicationActivationPolicyRegular))
          continue;
        for (SCWindow *window in content.windows) {
          if (!window.owningApplication || window.owningApplication.processID != candidate.processID ||
              window.windowLayer != 0 || !CGRectIntersectsRect(chosen.frame, window.frame)) continue;
          [apps addObject:candidate];
          [running addObject:process];
          break;
        }
      }
      if (!apps.count) { [self close]; return; }
      SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:chosen includingApplications:apps
                                                      exceptingWindows:@[]];
      if (!filter) { [self close]; return; }
      if (@available(macOS 14.2, *)) filter.includeMenuBar = NO;
      SCStreamConfiguration *config = [SCStreamConfiguration new];
      double scale = MIN(1., 1800. / MAX(chosen.width, chosen.height));
      config.width = MAX(2, (size_t)round(chosen.width * scale));
      config.height = MAX(2, (size_t)round(chosen.height * scale));
      config.minimumFrameInterval = CMTimeMake(1, 4);
      config.showsCursor = NO;
      config.capturesAudio = NO;
      config.queueDepth = 3;
      config.backgroundColor = NSColor.blackColor.CGColor;
      config.pixelFormat = kCVPixelFormatType_32BGRA;
      self.context = [CIContext contextWithOptions:@{kCIContextCacheIntermediates: @NO}];
      SCStream *capture = [[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
      dispatch_queue_t queue = dispatch_queue_create("solutions.mrdula.astra.private", DISPATCH_QUEUE_SERIAL);
      NSError *issue = nil;
      if (![capture addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:queue error:&issue]) {
        [self close]; return;
      }
      @synchronized(self) {
        if (self.ended) return;
        self.included = [running copy];
        self.stream = capture;
        [capture startCaptureWithCompletionHandler:^(NSError *failure) {
          if (failure) [self close];
        }];
      }
    }
  }];
}
@end

// One active session in the signed app. Tokens invalidate stale polls and
// stops. No JS callbacks run on capture queues or retain video buffers.
static AstraPrivateStream *privateStream;
static uint32_t privateEpoch;
static napi_value startPrivate(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[3], result;
    size_t count = 3;
    uint32_t display, length;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 3 || napi_get_value_uint32(env, args[0], &display) != napi_ok || !display ||
        napi_get_array_length(env, args[2], &length) != napi_ok || length > 64 || !CGPreflightScreenCaptureAccess())
      return failure(env, "Private sharing needs Screen Recording permission and a connected display.");
    auto identifier = [&](napi_value value) -> NSString * {
      char data[512];
      size_t size = 0;
      if (napi_get_value_string_utf8(env, value, data, sizeof(data), &size) != napi_ok ||
          !size || size >= sizeof(data)-1 || strlen(data) != size) return nil;
      return [NSString stringWithUTF8String:data];
    };
    NSString *bundle = identifier(args[1]);
    NSMutableSet *excluded = [NSMutableSet set];
    for (uint32_t i = 0; i < length; i++) {
      napi_value value;
      NSString *key = napi_get_element(env, args[2], i, &value) == napi_ok ? identifier(value) : nil;
      if (!key) return failure(env, "Invalid app exclusion.");
      [excluded addObject:key];
    }
    if (!bundle || [excluded containsObject:bundle] || ([bundle isEqual:@"*"] && !excluded.count))
      return failure(env, "Choose a private app or add an exclusion.");
    [privateStream close];
    privateStream = [AstraPrivateStream new];
    [privateStream start:display app:bundle exclusions:excluded];
    napi_create_uint32(env, ++privateEpoch, &result);
    return result;
  }
}
static bool validPrivateToken(napi_env env, napi_callback_info info) {
  napi_value arg;
  size_t count = 1;
  uint32_t token;
  napi_get_cb_info(env, info, &count, &arg, nullptr, nullptr);
  return count && privateStream && napi_get_value_uint32(env, arg, &token) == napi_ok && token == privateEpoch;
}
static napi_value pollPrivate(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    if (!validPrivateToken(env, info) || !CGPreflightScreenCaptureAccess()) return boolean(env, false);
    NSData *jpeg = nil;
    @synchronized(privateStream) {
      if (privateStream.ended) return boolean(env, false);
      for (NSRunningApplication *app in privateStream.included)
        if (app.terminated) return boolean(env, false);
      jpeg = privateStream.latest;
    }
    napi_value result;
    if (!jpeg) napi_get_null(env, &result);
    else if (napi_create_buffer_copy(env, jpeg.length, jpeg.bytes, nullptr, &result) != napi_ok)
      return boolean(env, false);
    return result;
  }
}
static napi_value stopPrivate(napi_env env, napi_callback_info info) {
  if (!validPrivateToken(env, info)) return boolean(env, false);
  [privateStream close];
  privateStream = nil;
  return boolean(env, true);
}
