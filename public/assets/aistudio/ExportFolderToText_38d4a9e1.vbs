
Option Explicit

Dim fso, shell, scriptFolder, outputFile
Dim outputPath, outputStream

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

' Folder where this script is located
scriptFolder = fso.GetParentFolderName(WScript.ScriptFullName)

' Output file
outputFile = "Combined_Files.txt"
outputPath = fso.BuildPath(scriptFolder, outputFile)

' Create output file (Unicode)
Set outputStream = fso.CreateTextFile(outputPath, True, True)

outputStream.WriteLine "COMBINED FILE EXPORT"
outputStream.WriteLine "Source Folder: " & scriptFolder
outputStream.WriteLine "Export Date: " & Now
outputStream.WriteLine String(80, "=")

' Recursively process folders
ProcessFolder fso.GetFolder(scriptFolder)

outputStream.Close

WScript.Echo "Export complete!" & vbCrLf & _
             "Output: " & outputPath

' ---------------------------------
' Process folder and subfolders
' ---------------------------------
Sub ProcessFolder(folder)

    Dim file, subFolder, inputStream
    Dim extension, content

    For Each file In folder.Files

        ' Skip this script and output file
        If LCase(file.Path) <> LCase(outputPath) Then

            outputStream.WriteLine ""
            outputStream.WriteLine String(80, "=")
            outputStream.WriteLine "FILE: " & file.Name
            outputStream.WriteLine "PATH: " & file.Path
            outputStream.WriteLine String(80, "-")

            On Error Resume Next

            Set inputStream = fso.OpenTextFile(file.Path, 1, False)

            If Err.Number = 0 Then
                content = inputStream.ReadAll
                inputStream.Close

                outputStream.WriteLine content
            Else
                outputStream.WriteLine "[Unable to read file: " & Err.Description & "]"
                Err.Clear
            End If

            On Error GoTo 0

        End If

    Next

    ' Process subfolders
    For Each subFolder In folder.SubFolders
        ProcessFolder subFolder
    Next

End Sub
