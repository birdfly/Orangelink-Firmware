Pod::Spec.new do |s|
  s.name           = 'OrangeDfu'
  s.version        = '1.0.0'
  s.summary        = 'Nordic Secure DFU wrapper for the OrangeLink updater'
  s.description    = 'Expo module wrapping NordicDFU (iOS-DFU-Library) for buttonless Secure DFU.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Nordic's official iOS DFU library (pinned minor; 4.17.0 verified at implementation time).
  s.dependency 'NordicDFU', '~> 4.17'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
